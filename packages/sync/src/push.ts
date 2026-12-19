import type { Client } from "@atcute/client";
import {
	type Did,
	isCanonicalResourceUri,
	isSpaceRecordUri,
	type ResourceUri,
} from "@atcute/lexicons/syntax";
import * as TID from "@atcute/tid";
import type { RecordUri } from "@lichen-wiki/client/at-uri";
import type { BlobRef } from "@lichen-wiki/client/blobs";
import {
	type CheckProblem,
	checkNewNoteTitle,
	checkRevision,
} from "@lichen-wiki/client/check";
import { createDiff } from "@lichen-wiki/client/diff";
import { revisionMessage } from "@lichen-wiki/client/fields";
import { applyCreates, putRecord } from "@lichen-wiki/client/pds-write";
import { describeProblem } from "@lichen-wiki/client/problems";
import {
	newNoteWrites,
	type RecordWrite,
	revisionWrite,
	snapshotWrite,
} from "@lichen-wiki/client/writes";
import { canWrite, getNote, isSlugTaken } from "./appview.ts";
import { titleFromPath } from "./filenames.ts";
import { isNotePath } from "./folders.ts";
import {
	checkImage,
	type ImageRefusal,
	ImageUploader,
	type Shrink,
} from "./image-upload.ts";
import {
	type AddedImage,
	type NoteFile,
	NoteImages,
	syncedNote,
	uploadsOf,
} from "./images.ts";
import type { SyncedNote, WikiState } from "./sync-state.ts";
import type { Vault } from "./vault.ts";
import { pollUntil, type WaitOptions } from "./wait.ts";

type HeadOutcome = "accepted" | "lost" | "timeout";

// The appview types its URIs as any at-uri; a record names its wiki, note and parent by a record's, public or in a space.
function recordUri(uri: ResourceUri): RecordUri {
	if (isCanonicalResourceUri(uri) || isSpaceRecordUri(uri)) return uri;
	throw new Error(`${uri} names no record`);
}

/** Polls until the appview names `revision` the head; `parent` is null for a new note. */
async function waitForHead(
	appview: Client,
	uri: ResourceUri,
	revision: string,
	parent: string | null,
	wait: WaitOptions,
): Promise<HeadOutcome> {
	const outcome = await pollUntil(wait, async () => {
		const head = (await getNote(appview, uri))?.latestRevisionUri ?? null;
		if (head === revision) return "accepted" as const;
		// Another revision took the parent; one built on ours within the wait reads the same.
		if (head !== parent) return "lost" as const;
		return null;
	});
	return outcome ?? "timeout";
}

export interface PushReport {
	readonly pushed: readonly string[];
	readonly created: readonly string[];
	/** Their note moved since the last sync: a pull merges them first. */
	readonly behind: readonly string[];
	/** Their revision lost the head to another; a pull merges them. */
	readonly lost: readonly string[];
	/** The appview had not taken their revision as head when the wait ended. */
	readonly pending: readonly string[];
	/** New files whose title mints a slug the wiki already holds. */
	readonly taken: readonly string[];
	/** Ingest would drop them. */
	readonly refused: readonly { path: string; problem: CheckProblem }[];
	/** Their note stays as it is on Lichen until the image is put right. */
	readonly images: readonly ImageRefusal[];
	/** New paths of synced files renamed while the plugin was not watching. */
	readonly moved: readonly string[];
	/** Synced files no longer at their path, renamed or deleted. */
	readonly missing: readonly string[];
	/** New files left as they are while a synced file is missing, since one may be it renamed. */
	readonly heldBack: readonly string[];
}

interface PlannedEdit {
	readonly uri: ResourceUri;
	readonly synced: SyncedNote;
	/** With each of `images` as the file writes it, until it is uploaded. */
	readonly content: string;
	readonly images: readonly AddedImage[];
}

interface PlannedNote {
	readonly path: string;
	readonly title: string;
	readonly slug: string;
	readonly content: string;
	readonly images: readonly AddedImage[];
}

/** What a push would write, read from the vault alone, with what it cannot write and why. */
export interface PushPlan {
	readonly edits: readonly PlannedEdit[];
	readonly notes: readonly PlannedNote[];
	/** Synced files found at a new path, which keep their note. */
	readonly moves: readonly {
		synced: SyncedNote;
		uri: ResourceUri;
		path: string;
	}[];
	readonly refused: PushReport["refused"];
	readonly images: PushReport["images"];
	readonly missing: readonly string[];
	readonly heldBack: readonly string[];
}

interface PushRun {
	readonly appview: Client;
	readonly pds: Client;
	readonly author: Did;
	readonly wiki: RecordUri;
	readonly wait: WaitOptions;
	readonly message: string | undefined;
	readonly uploader: ImageUploader;
	readonly uploads: Map<string, string>;
	readonly state: Record<string, SyncedNote>;
	/** Slugs this run created notes for: two files in different subfolders can share a name. */
	readonly slugs: Set<string>;
	readonly report: { [K in keyof PushReport]: PushReport[K][number][] };
}

export async function planPush(
	vault: Vault,
	folder: string,
	known: WikiState,
	/** Whether the push can shrink an image too large for Lichen. */
	shrinks = false,
): Promise<PushPlan> {
	const noteImages = new NoteImages(vault, folder, known, null);
	const images: ImageRefusal[] = [];
	const takesImages = async (path: string, file: NoteFile) => {
		const refusals = await refusedImages(vault, path, file, shrinks);
		images.push(...refusals);
		return refusals.length === 0;
	};
	const edits: PlannedEdit[] = [];
	const refused: PushReport["refused"][number][] = [];
	const missing = new Map<ResourceUri, SyncedNote>();
	for (const [uri, synced] of Object.entries(known) as [
		ResourceUri,
		SyncedNote,
	][]) {
		const file = await noteImages.read(synced.path, synced.base);
		if (file === null) missing.set(uri, synced);
		else if (file.text !== synced.base || file.added.length > 0) {
			const problem = checkRevision(file.text, undefined, []);
			if (problem) refused.push({ path: synced.path, problem });
			else if (await takesImages(synced.path, file)) {
				edits.push({ uri, synced, content: file.text, images: file.added });
			}
		}
	}

	const syncedPaths = new Set(Object.values(known).map((note) => note.path));
	const newFiles = new Map<string, NoteFile>();
	for (const path of await vault.list(folder)) {
		if (syncedPaths.has(path) || !isNotePath(folder, path)) continue;
		const file = await noteImages.read(path);
		if (file !== null) newFiles.set(path, file);
	}

	const moves = matchMoves(missing, newFiles).map(([uri, path]) => {
		const synced = missing.get(uri) as SyncedNote;
		missing.delete(uri);
		newFiles.delete(path);
		return { synced, uri, path };
	});

	const notes: PlannedNote[] = [];
	const heldBack: string[] = [];
	for (const [path, file] of newFiles) {
		if (missing.size > 0) {
			heldBack.push(path);
			continue;
		}
		const title = titleFromPath(path);
		const titleCheck = checkNewNoteTitle(title);
		if ("problem" in titleCheck) {
			refused.push({ path, problem: titleCheck.problem });
			continue;
		}
		const { slug } = titleCheck;
		const problem = checkRevision(file.text, undefined, []);
		if (problem) refused.push({ path, problem });
		else if (await takesImages(path, file)) {
			notes.push({ path, title, slug, content: file.text, images: file.added });
		}
	}

	return {
		edits,
		notes,
		moves,
		refused,
		images,
		missing: [...missing.values()].map((note) => note.path),
		heldBack,
	};
}

async function refusedImages(
	vault: Vault,
	path: string,
	{ added, missing }: NoteFile,
	shrinks: boolean,
): Promise<ImageRefusal[]> {
	const refusals = missing.map((image) => ({
		path,
		image,
		reason: "No such image here.",
	}));
	for (const { path: image } of added) {
		const reason = await checkImage(vault, image, shrinks);
		if (reason) refusals.push({ path, image, reason });
	}
	return refusals;
}

/** Edits become revisions on their notes' heads, and new files become notes. */
export async function applyPush(
	appview: Client,
	pds: Client,
	author: Did,
	wiki: ResourceUri,
	known: WikiState,
	plan: PushPlan,
	wait: WaitOptions,
	{ vault, shrink }: { vault: Vault; shrink?: Shrink },
	typedMessage?: string,
): Promise<{ state: WikiState; report: PushReport }> {
	if (!(await canWrite(appview, wiki, author))) {
		throw new Error(`${author} cannot edit ${wiki}`);
	}
	const message = revisionMessage(typedMessage);
	// The check lichen.wiki runs on an edit, on every write before the first: ingest drops a refused one silently.
	for (const { content } of [...plan.edits, ...plan.notes]) {
		const problem = checkRevision(content, message, []);
		if (problem) throw new Error(describeProblem(problem, "en"));
	}
	const run: PushRun = {
		appview,
		pds,
		author,
		wiki: recordUri(wiki),
		wait,
		message,
		uploader: new ImageUploader(vault, pds, author, wiki, shrink),
		uploads: uploadsOf(known),
		state: { ...known },
		slugs: new Set(),
		report: {
			pushed: [],
			created: [],
			behind: [],
			lost: [],
			pending: [],
			taken: [],
			refused: [...plan.refused],
			images: [...plan.images],
			moved: plan.moves.map((move) => move.path),
			missing: [...plan.missing],
			heldBack: [...plan.heldBack],
		},
	};

	for (const edit of plan.edits) await pushEdit(run, edit);
	for (const { synced, uri, path } of plan.moves) {
		run.state[uri] = { ...synced, path };
	}
	for (const note of plan.notes) await createNote(run, note);
	return { state: run.state, report: run.report };
}

// Only text that one missing note and one new file share pairs them: anything
// looser could bind a file to the wrong note.
function matchMoves(
	missing: ReadonlyMap<ResourceUri, SyncedNote>,
	newFiles: ReadonlyMap<string, NoteFile>,
): [ResourceUri, string][] {
	const count = (texts: Iterable<string>) => {
		const counts = new Map<string, number>();
		for (const text of texts) counts.set(text, (counts.get(text) ?? 0) + 1);
		return counts;
	};
	const missingTexts = count([...missing.values()].map((note) => note.base));
	const newTexts = count([...newFiles.values()].map((file) => file.text));
	const unique = (text: string) =>
		missingTexts.get(text) === 1 && newTexts.get(text) === 1;

	return [...missing].flatMap(([uri, note]) => {
		if (!unique(note.base)) return [];
		const path = [...newFiles].find(([, file]) => file.text === note.base)?.[0];
		return path === undefined ? [] : [[uri, path] as [ResourceUri, string]];
	});
}

async function pushEdit(
	run: PushRun,
	{ uri, synced, ...planned }: PlannedEdit,
): Promise<void> {
	const current = await getNote(run.appview, uri);
	// Deleted since the pull, which the next pull settles.
	if (current === null || current.latestRevisionUri !== synced.head) {
		run.report.behind.push(synced.path);
		return;
	}

	const uploaded = await uploadImages(run, synced.path, planned);
	if (!uploaded) return;
	const { content, blobs } = uploaded;

	const noteRef = recordUri(uri);
	const createdAt = new Date().toISOString();
	const revision = revisionWrite(run.author, TID.now(), {
		noteRef,
		parentRevision: recordUri(current.latestRevisionUri),
		diff: createDiff(current.content, content),
		message: run.message,
		blobs,
		createdAt,
	});
	await putRecord(run.pds, revision);
	const snapshot = snapshotWrite(run.author, {
		noteRef,
		wikiRef: run.wiki,
		slug: current.slug,
		title: current.title,
		content,
		atRevision: revision.uri,
		createdAt,
	});
	await settle(run, {
		kind: "pushed",
		uri,
		path: synced.path,
		content,
		revision,
		parent: current.latestRevisionUri,
		snapshot,
	});
}

async function createNote(
	run: PushRun,
	{ path, title, slug, ...planned }: PlannedNote,
): Promise<void> {
	if (run.slugs.has(slug) || (await isSlugTaken(run.appview, run.wiki, slug))) {
		run.report.taken.push(path);
		return;
	}
	const uploaded = await uploadImages(run, path, planned);
	if (!uploaded) return;
	const { content, blobs } = uploaded;
	run.slugs.add(slug);

	const writes = newNoteWrites(run.author, {
		wikiRef: run.wiki,
		slug,
		title,
		content,
		message: run.message,
		blobs,
		createdAt: new Date().toISOString(),
	});
	await applyCreates(run.pds, [writes.note, writes.revision]);
	await settle(run, {
		kind: "created",
		uri: writes.note.uri,
		path,
		content,
		revision: writes.revision,
		parent: null,
		snapshot: writes.snapshot,
	});
}

/** The note's text and blobs once its images are uploaded, or null with the reason reported. */
async function uploadImages(
	run: PushRun,
	path: string,
	planned: Pick<PlannedEdit, "content" | "images">,
): Promise<{ content: string; blobs: BlobRef[] } | null> {
	const result = await run.uploader.upload(
		path,
		planned.content,
		planned.images,
	);
	if ("refusal" in result) {
		run.report.images.push(result.refusal);
		return null;
	}
	const { content, blobs, uploads } = result;
	const problem = checkRevision(content, run.message, blobs);
	if (problem) {
		run.report.refused.push({ path, problem });
		return null;
	}
	for (const [id, url] of uploads) run.uploads.set(id, url);
	return { content, blobs };
}

interface Written {
	readonly kind: "pushed" | "created";
	readonly uri: ResourceUri;
	readonly path: string;
	readonly content: string;
	readonly revision: RecordWrite;
	readonly parent: string | null;
	readonly snapshot: RecordWrite;
}

async function settle(run: PushRun, written: Written): Promise<void> {
	const { uri, path, revision } = written;
	const outcome = await waitForHead(
		run.appview,
		uri,
		revision.uri,
		written.parent,
		run.wait,
	);
	if (outcome !== "accepted") {
		run.report[outcome === "lost" ? "lost" : "pending"].push(path);
		return;
	}
	run.state[uri] = syncedNote(path, revision.uri, written.content, run.uploads);
	run.report[written.kind].push(path);
	await writeSnapshot(run.pds, written.snapshot);
}

// A snapshot only helps a later rebuild, so failing to write one fails nothing.
async function writeSnapshot(
	pds: Client,
	snapshot: RecordWrite,
): Promise<void> {
	try {
		await putRecord(pds, snapshot);
	} catch (err) {
		console.warn(`[lichen-sync] snapshot ${snapshot.uri} not written`, err);
	}
}
