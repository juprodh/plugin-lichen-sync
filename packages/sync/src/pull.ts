import type { Client } from "@atcute/client";
import type { ResourceUri } from "@atcute/lexicons/syntax";
import { getImage, getNote, listNotes } from "./appview.ts";
import { claimPath, conflictCopyPath, usedStems } from "./filenames.ts";
import { hasImages, NoteImages, siteImages, syncedNote } from "./images.ts";
import { mergeText } from "./merge.ts";
import type { SyncedNote, WikiState } from "./sync-state.ts";
import type { Vault } from "./vault.ts";

/** A file's local text, moved to a copy. */
interface Copy {
	readonly path: string;
	readonly copy: string;
}

export interface PullReport {
	readonly written: readonly string[];
	/** Edited here and took the remote changes too, so they still need a push. */
	readonly merged: readonly string[];
	/** Copies of local edits that overlapped a remote change. */
	readonly conflictCopies: readonly Copy[];
	/** Copies of files found at a note's name with no sync state to merge from. */
	readonly recoveredCopies: readonly Copy[];
	/** Files of notes deleted on lichen.wiki, removed here. */
	readonly deleted: readonly string[];
	/** Copies of local edits to notes deleted on lichen.wiki, their files removed. */
	readonly deletedCopies: readonly Copy[];
	/** Synced notes the wiki no longer lists, their files left as they are. */
	readonly gone: readonly string[];
	/** How many images came in, or with images not wanted, would have. */
	readonly images: number;
	/** Files showing an image from lichen.wiki, since it could not be downloaded; the next sync tries again. */
	readonly linkedImages: readonly string[];
}

export async function pullWiki(
	appview: Client,
	vault: Vault,
	wiki: ResourceUri,
	folder: string,
	known: WikiState,
	{
		onRead,
		bringsImages = true,
	}: {
		/** Told of each note read, by how many were so far. */
		onRead?: (count: number) => void;
		/** Off, images that are not here stay linked to lichen.wiki. */
		bringsImages?: boolean;
	} = {},
): Promise<{ state: WikiState; report: PullReport }> {
	const state: Record<string, SyncedNote> = { ...known };
	const report = {
		written: [] as string[],
		merged: [] as string[],
		conflictCopies: [] as Copy[],
		recoveredCopies: [] as Copy[],
		deleted: [] as string[],
		deletedCopies: [] as Copy[],
	};
	const images = new NoteImages(
		vault,
		folder,
		known,
		bringsImages ? (image) => getImage(appview, wiki, image) : null,
	);
	const listed = new Set<string>();
	let read = 0;
	const used = usedStems(Object.values(known).map((note) => note.path));

	for await (const view of listNotes(appview, wiki)) {
		listed.add(view.uri);
		const synced = known[view.uri];
		if (view.status === "deleted") {
			if (synced) await removeDeleted(vault, images, folder, synced, report);
			delete state[view.uri];
			continue;
		}
		if (synced?.head === view.latestRevisionUri) {
			if (hasImages(synced.base)) {
				const file = await images.read(synced.path, synced.base);
				if (file) await images.refresh(synced.path, file);
			}
			continue;
		}

		const note = await getNote(appview, view.uri);
		onRead?.(++read);
		if (note === null) continue;

		const path = synced ? synced.path : claimPath(folder, note, used);
		const content = siteImages(note.content);
		const file = await images.read(path, synced?.base ?? "", content);
		const local = file?.text ?? null;

		if (file && local === content) {
			// Already the head: a lost sync state, or the same edit made on both sides.
			await images.refresh(path, file);
		} else if (local === null || local === synced?.base) {
			await images.write(path, content, file?.shown);
			report.written.push(path);
		} else if (!synced) {
			// Likely this note's file from a lost sync state, at an unknown revision: nothing to merge from.
			report.recoveredCopies.push(
				await writeConflictCopy(vault, images, folder, path, local),
			);
			await images.write(path, content, file?.shown);
		} else {
			const merged = mergeText(synced.base, local, content);
			if (merged === null) {
				report.conflictCopies.push(
					await writeConflictCopy(vault, images, folder, path, local),
				);
				await images.write(path, content, file?.shown);
			} else if (merged !== local) {
				await images.write(path, merged, file?.shown);
				report.merged.push(path);
			}
		}
		// getNote's head, not the listing's: the note may have moved in between.
		state[view.uri] = syncedNote(
			path,
			note.latestRevisionUri,
			content,
			images.uploads,
		);
	}

	const gone = Object.entries(known)
		.filter(([uri]) => !listed.has(uri))
		.map(([, note]) => note.path);
	return {
		state,
		report: {
			...report,
			gone,
			images: images.brought,
			linkedImages: [...images.linked],
		},
	};
}

// lichen.wiki keeps a deleted note's history, so only a local edit needs keeping here.
async function removeDeleted(
	vault: Vault,
	images: NoteImages,
	folder: string,
	synced: SyncedNote,
	report: { deleted: string[]; deletedCopies: Copy[] },
): Promise<void> {
	const file = await images.read(synced.path, synced.base);
	if (file === null) return;
	if (file.text !== synced.base) {
		report.deletedCopies.push(
			await writeConflictCopy(vault, images, folder, synced.path, file.text),
		);
	} else {
		report.deleted.push(synced.path);
	}
	await vault.remove(synced.path);
}

async function writeConflictCopy(
	vault: Vault,
	images: NoteImages,
	folder: string,
	path: string,
	content: string,
): Promise<Copy> {
	for (let n = 1; ; n++) {
		const copy = conflictCopyPath(folder, path, n);
		if ((await vault.read(copy)) === null) {
			await images.write(copy, content);
			return { path, copy };
		}
	}
}
