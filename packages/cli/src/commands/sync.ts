import { homedir } from "node:os";
import { dirname, resolve, sep } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { isActorIdentifier, type ResourceUri } from "@atcute/lexicons/syntax";
import { checkRevision } from "@lichen-wiki/client/check";
import { revisionMessage } from "@lichen-wiki/client/fields";
import { describeProblem } from "@lichen-wiki/client/problems";
import { getNote, getWiki, listNotes } from "@lichen-wiki/sync/appview";
import { bareActor } from "@lichen-wiki/sync/identity";
import { unusedImages } from "@lichen-wiki/sync/images";
import { plural } from "@lichen-wiki/sync/plural";
import type { PullReport } from "@lichen-wiki/sync/pull";
import { pullWiki } from "@lichen-wiki/sync/pull";
import {
	applyPush,
	type PushPlan,
	type PushReport,
	planPush,
} from "@lichen-wiki/sync/push";
import type { WikiState } from "@lichen-wiki/sync/sync-state";
import type { Vault } from "@lichen-wiki/sync/vault";
import { parseWikiRef, yourWikis } from "@lichen-wiki/sync/wiki-search";
import { type Account, savedAccount } from "../account.ts";
import { askUntil } from "../ask-until.ts";
import { attention } from "../attention.ts";
import type { Command, Context } from "../command.ts";
import { CliError, toCliError } from "../errors.ts";
import { findLinkedFolder, writeFolderLink } from "../folder-state.ts";
import { folderVault } from "../fs-vault.ts";
import { plainText } from "../output.ts";
import { ownerDid } from "../owner.ts";
import { previewVault } from "../preview-vault.ts";
import { notice, paint } from "../theme.ts";
import { wikiLink, wikiRef } from "../wiki-label.ts";

// The whole linked folder is the wiki, as a whole-vault wiki is in the plugin.
const FOLDER = "";

type WikiView = NonNullable<Awaited<ReturnType<typeof getWiki>>>;

/** Why the folder's edits stay unpublished. */
interface Blocked {
	readonly code: "not-logged-in" | "cannot-edit";
	readonly message: string;
	readonly paths: readonly string[];
}

/** A folder and the wiki it syncs with. */
interface Linked {
	readonly root: string;
	readonly wiki: ResourceUri;
	readonly known: WikiState;
	readonly isNew: boolean;
}

interface Outcome {
	readonly pulled: PullReport;
	readonly pushed: PushReport;
	readonly blocked: Blocked | null;
	/** Images brought in by a sync that no note shows any more. */
	readonly unused: readonly string[];
}

export const sync: Command = {
	args: "[wiki]",
	maxArgs: Number.POSITIVE_INFINITY,
	summary: "Sync this folder with its wiki",
	details: `Bring the wiki's changes into this folder, then yours to Lichen. The first sync
links the folder to the wiki you name: @owner/wiki, or its lichen.wiki link.
lichen status shows what a sync would do.

Exits 0 when the folder and the wiki match, 1 when they differ, and 2 when the
sync could not run.`,
	options: {
		message: {
			type: "string",
			short: "m",
			value: "<text>",
			about: "Edit summary, shown in each note's history",
		},
	},
	examples: [
		["sync @alice.bsky.social/garden", "Link this folder, and bring notes in"],
		['sync -m "Plant the moss notes"', "Sync, with an edit summary"],
	],
	async run(context, { values, positionals }) {
		checkArguments(context, positionals, values["message"]);
		const account = await savedAccount(context.env);
		context.out.progress("Finding the wiki");
		const linked = await linkedWiki(context, account, positionals[0]);
		return syncFolder(context, account, linked, {
			message: values["message"],
			preview: false,
		});
	},
};

/** Syncs, or with `preview` shows what a sync would do, changing nothing. */
export async function syncFolder(
	context: Context,
	account: Account | null,
	{ root, wiki, known, isNew }: Linked,
	{
		message,
		preview,
	}: { message?: string | boolean | undefined; preview: boolean },
): Promise<0 | 1> {
	const { out, appview } = context;
	const view = await getWiki(appview, wiki, account?.did);
	if (!view) throw await unseenWiki(context, account, wiki);

	if (preview) showHeader(context, view, root, account);
	else {
		const verb = isNew ? "Linking" : "Syncing";
		const joint = isNew ? "to" : "with";
		out.note(paint("punct", `${verb} ${root} ${joint} ${viewRef(view)}`));
	}
	const files = folderVault(root);
	const vault = preview ? previewVault(files) : files;
	const total = isNew ? `/${view.noteCount}` : "";
	out.progress("Reading notes");
	const { state, report: pulled } = await pullWiki(
		appview,
		vault,
		wiki,
		FOLDER,
		known,
		{
			onRead: (count) => out.progress(`Reading notes ${count}${total}`),
			bringsImages: !preview,
		},
	);
	if (!preview) await writeFolderLink(root, { wiki, notes: state });

	const plan = await planPush(vault, FOLDER, state);
	const blocked = blockedFrom(context, plan, account, view);
	const pushed =
		blocked || !account || plannedPaths(plan).length === 0
			? unpublished(plan)
			: preview
				? await previewPush(context, wiki, plan)
				: await publish(context, plan, {
						account,
						view,
						root,
						vault,
						state,
						message,
					});

	const unused = preview ? [] : await unusedSince(root, vault, known);
	const outcome = { pulled, pushed, blocked, unused };
	const link = await missingLink(context, view, state, pushed.missing);
	const matches = showOutcome(context, outcome, view, { preview, plan, link });
	out.data({ wiki, folder: root, ...outcome, matches });
	return matches ? 0 : 1;
}

async function unusedSince(
	root: string,
	vault: Vault,
	before: WikiState,
): Promise<string[]> {
	const after = (await findLinkedFolder(root))?.link.notes ?? before;
	return unusedImages(vault, FOLDER, before, after);
}

/** The wiki as a heading, then the folder and what the account may do there. */
function showHeader(
	{ out }: Context,
	view: WikiView,
	root: string,
	account: Account | null,
): void {
	const access = !account
		? "log in to edit"
		: view.viewer?.canWrite
			? "can edit"
			: "can read";
	const home = homedir() + sep;
	const field = (name: string, value: string) => [
		{ text: name, show: (fit: string) => paint("punct", fit) },
		{ text: value },
	];
	out.line(
		`${paint("heading", plainText(view.name))} ${out.link(viewRef(view), viewLink(view))}`,
	);
	out.line();
	out.rows([
		field(
			"folder",
			root.startsWith(home) ? `~${sep}${root.slice(home.length)}` : root,
		),
		field("notes", String(view.noteCount)),
		field("access", access),
	]);
	out.line();
}

function checkArguments(
	{ self }: Context,
	positionals: readonly string[],
	message: string | boolean | undefined,
): void {
	// Unquoted, a message leaves its first word to -m and the rest as arguments.
	if (message && positionals.some((typed) => !parseWikiRef(typed)?.slug)) {
		throw new CliError(
			"usage",
			`The message needs quotes: ${self} sync -m "${[message, ...positionals].join(" ")}"`,
		);
	}
	if (typeof message === "string") editSummary(message);
	const [typed] = positionals;
	if (typed !== undefined && !parseWikiRef(typed)?.slug)
		throw notAWiki(typed, self);
	if (positionals.length > 1) {
		throw new CliError(
			"usage",
			`Name one wiki, not ${positionals.length}: ${positionals.join(" ")}`,
		);
	}
}

/** Where to delete on Lichen what was deleted here: the note when there is one, else the wiki. */
async function missingLink(
	{ appview }: Context,
	view: WikiView,
	state: WikiState,
	missing: readonly string[],
): Promise<string> {
	const found = Object.entries(state).find(
		([, { path }]) => path === missing[0],
	);
	if (missing.length !== 1 || !found) return viewLink(view);
	const note = await getNote(appview, found[0] as ResourceUri);
	return note
		? `${viewLink(view)}/${encodeURIComponent(note.slug)}`
		: viewLink(view);
}

/** `@owner/wiki`, or the address kept in the folder when Lichen cannot name it. */
async function linkedRef(
	{ appview }: Context,
	wiki: ResourceUri,
): Promise<string> {
	const view = await getWiki(appview, wiki).catch(() => null);
	return view ? viewRef(view) : wiki;
}

function blockedFrom(
	{ self }: Context,
	plan: PushPlan,
	account: Account | null,
	view: WikiView,
): Blocked | null {
	const paths = plannedPaths(plan);
	if (paths.length === 0) return null;
	if (!account) {
		return {
			code: "not-logged-in",
			message: `Not synced, log in first: ${self} login`,
			paths,
		};
	}
	if (view.viewer?.canWrite) return null;
	return {
		code: "cannot-edit",
		message: `Not synced, you can't edit ${viewRef(view)}, ask its owner to add you`,
		paths,
	};
}

async function publish(
	context: Context,
	plan: PushPlan,
	push: {
		account: Account;
		view: WikiView;
		root: string;
		vault: Vault;
		state: WikiState;
		message: string | boolean | undefined;
	},
): Promise<PushReport> {
	const { out, ask } = context;
	const { account, view, root, vault, state } = push;
	if (ask && push.message === undefined) {
		out.note("To sync to Lichen:");
		showPlan((row) => out.note(`  ${row}`), plan);
	}
	const message = await editMessage(context, push.message);
	out.progress(
		`Syncing ${countNotes(plan.edits.length + plan.notes.length)} to Lichen`,
	);
	const result = await applyPush(
		context.appview,
		await context.pds(account),
		account.did,
		view.uri,
		state,
		plan,
		{ sleep },
		{ vault },
		message,
	);
	await writeFolderLink(root, { wiki: view.uri, notes: result.state });
	return result.report;
}

function unpublished(plan: PushPlan): PushReport {
	return {
		pushed: [],
		created: [],
		behind: [],
		lost: [],
		pending: [],
		taken: [],
		moved: [],
		refused: plan.refused,
		images: plan.images,
		missing: plan.missing,
		heldBack: plan.heldBack,
	};
}

/** The report `applyPush` would give if lichen.wiki stood still. */
async function previewPush(
	{ appview }: Context,
	wiki: ResourceUri,
	plan: PushPlan,
): Promise<PushReport> {
	// One listing, where a read per new note would meet the rate limit on a first publish.
	const slugs = new Set<string>();
	if (plan.notes.length > 0) {
		for await (const { slug } of listNotes(appview, wiki)) slugs.add(slug);
	}
	const created: string[] = [];
	const taken: string[] = [];
	for (const { path, slug } of plan.notes) {
		(slugs.has(slug) ? taken : created).push(path);
		slugs.add(slug);
	}
	return {
		...unpublished(plan),
		pushed: plan.edits.map(({ synced }) => synced.path),
		created,
		taken,
		moved: plan.moves.map(({ path }) => path),
	};
}

/** The folder's wiki, linking the current folder when it has none and `typed` names one. */
async function linkedWiki(
	context: Context,
	account: Account | null,
	typed: string | undefined,
): Promise<Linked> {
	const linked = await findLinkedFolder(context.cwd);
	if (linked) {
		const { root, link } = linked;
		if (typed && !(await names(context, account, typed, link.wiki))) {
			throw new CliError(
				"usage",
				`This folder already syncs with ${await linkedRef(context, link.wiki)}, use another folder`,
			);
		}
		return { root, wiki: link.wiki, known: link.notes, isNew: false };
	}

	const root = resolve(context.cwd);
	// Linking takes every markdown file below it into the wiki, which from a home folder or the root would be most of the disk.
	if (root === homedir() || dirname(root) === root) {
		throw new CliError(
			"usage",
			`Run ${context.self} sync in the folder for the wiki, not in ${root}`,
		);
	}
	const wiki = typed
		? await resolveTyped(context, account, typed)
		: await chooseWiki(context, account);
	return { root, wiki, known: {}, isNew: true };
}

async function names(
	context: Context,
	account: Account | null,
	typed: string,
	wiki: ResourceUri,
): Promise<boolean> {
	try {
		return (await resolveTyped(context, account, typed)) === wiki;
	} catch (err) {
		if (toCliError(err).code === "wiki-not-found") return false;
		throw err;
	}
}

function notAWiki(typed: string, self: string): CliError {
	const owner = bareActor(typed).replace(/\/$/, "");
	if (isActorIdentifier(owner)) {
		return new CliError(
			"usage",
			`"${typed}" names an owner, not a wiki, see their wikis: ${self} list @${owner}`,
		);
	}
	return new CliError(
		"usage",
		`"${typed}" is not a wiki, it should look like @owner/wiki or a lichen.wiki link`,
	);
}

async function resolveTyped(
	context: Context,
	account: Account | null,
	typed: string,
): Promise<ResourceUri> {
	const ref = parseWikiRef(typed);
	if (!ref?.slug) throw notAWiki(typed, context.self);
	const did = await ownerDid(ref.actor);
	const view = await getWiki(context.appview, { did, slug: ref.slug });
	if (!view) throw await unseenWiki(context, account, typed);
	return view.uri;
}

/** lichen.wiki answers the same for a wiki that is missing and one the reader may not see, so this rules out a lapsed session. */
async function unseenWiki(
	{ pds, self }: Context,
	account: Account | null,
	named: string,
): Promise<CliError> {
	if (account) await pds(account);
	const hint = account ? "" : `, log in to check: ${self} login`;
	return new CliError(
		"wiki-not-found",
		`No wiki at ${named}, or it's private${hint}`,
	);
}

async function chooseWiki(
	context: Context,
	account: Account | null,
): Promise<ResourceUri> {
	const { out, ask, appview, self } = context;
	if (!ask || !account) throw unlinkedFolder(self);
	const wikis = await yourWikis(appview, account.did);
	if (wikis.length === 0) throw unlinkedFolder(self);
	wikis.forEach((wiki, i) => {
		out.note(
			`  ${paint("ask", String(i + 1))}. ${wikiRef(wiki)}  ${paint("heading", plainText(wiki.name))}`,
		);
	});
	return askUntil(
		ask,
		out,
		"Which wiki does this folder sync with? Type its number or @owner/wiki",
		(answer) =>
			wikis[Number(answer) - 1]?.uri ?? resolveTyped(context, account, answer),
	);
}

export function unlinkedFolder(self: string): CliError {
	return new CliError(
		"usage",
		`This folder isn't linked to a wiki yet, run: ${self} sync @owner/wiki (find yours with ${self} list, or create one with ${self} new)`,
	);
}

function showPlan(
	print: (row: string) => void,
	plan: PushPlan,
	taken: readonly string[] = [],
): void {
	for (const { synced } of plan.edits)
		print(`${paint("edited", "~")} ${synced.path}`);
	for (const { path } of plan.notes)
		if (!taken.includes(path)) print(`${paint("to", "+")} ${path}`);
	for (const { synced, path } of plan.moves)
		print(`${paint("to", "→")} ${synced.path} → ${path}`);
}

/** Returns whether the folder and the wiki match. */
function showOutcome(
	{ out, self }: Context,
	{ pulled, pushed, blocked, unused }: Outcome,
	view: WikiView,
	{ preview, plan, link }: { preview: boolean; plan: PushPlan; link: string },
): boolean {
	const row = (
		role: "from" | "to" | "ok" | "removed",
		symbol: string,
		text: string,
	) => out.line(`${paint(role, symbol)} ${text}`);
	for (const path of pulled.written) row("from", "↓", path);
	for (const path of pulled.merged)
		row("from", "↓", `${path} (merged with your edits)`);
	for (const path of pulled.deleted)
		row("removed", "✗", `${path} (deleted on Lichen)`);
	if (pulled.images > 0) row("from", "↓", countImages(pulled.images));
	if (preview || blocked) {
		showPlan((text) => out.line(text), plan, pushed.taken);
	} else {
		for (const path of pushed.pushed) row("to", "↑", path);
		for (const path of pushed.created) row("to", "↑", `${path} (new)`);
		for (const path of pushed.moved) row("to", "→", path);
	}

	for (const path of pushed.pending) {
		row("ok", "✓", `Synced, should appear on Lichen soon: ${path}`);
	}
	const kinds = attention(pulled, pushed, { self, missingLink: link });
	for (const { lines, hints } of kinds) {
		for (const line of lines) out.line(notice("warning", line));
		for (const hint of hints) out.line(notice("hint", hint));
	}
	for (const { path, problem } of pushed.refused) {
		row("removed", "✗", `${path}: ${describeProblem(problem, "en")}`);
	}
	for (const { path, image, reason } of pushed.images) {
		row("removed", "✗", `${path}: ${image}: ${reason}`);
	}
	for (const path of unused) {
		out.line(
			notice(
				"hint",
				`No note shows ${path} any more, delete it if you don't need it`,
			),
		);
	}
	if (blocked) out.line(notice("warning", blocked.message));

	const brought = [
		pulled.written,
		pulled.merged,
		pulled.deleted,
		pulled.conflictCopies,
		pulled.recoveredCopies,
		pulled.deletedCopies,
	].flat().length;
	const sent = pushed.pushed.length + pushed.created.length;
	const left =
		kinds.flatMap(({ lines }) => lines).length +
		pushed.refused.length +
		pushed.images.length +
		(blocked?.paths.length ?? 0);
	const label = out.link(viewRef(view), viewLink(view));
	if (
		preview &&
		brought + pulled.images + left + plannedPaths(plan).length > 0
	) {
		out.line(wouldDo(brought, pulled.images, sent, left));
		return false;
	}

	const counts = [
		...(brought > 0 ? [`${brought} in`] : []),
		...(sent > 0 ? [`${sent} out`] : []),
		...(pushed.pending.length > 0 ? [`${pushed.pending.length} pending`] : []),
		...(left > 0 ? [needAttention(left)] : []),
	];
	const matches = left + pushed.pending.length === 0;
	const mark = matches ? paint("ok", "✓") : paint("warning", "!");
	out.line(`${mark} ${counts.join(", ") || "In sync"} · ${label}`);
	return matches;
}

function wouldDo(
	brought: number,
	images: number,
	sent: number,
	left: number,
): string {
	const steps = [
		...(brought > 0 ? [`${countNotes(brought)} from Lichen`] : []),
		...(images > 0 ? [`${countImages(images)} from Lichen`] : []),
		...(sent > 0 ? [`${countNotes(sent)} to Lichen`] : []),
	];
	const would =
		steps.length > 0 || left === 0
			? [
					`Would ${steps.length > 0 ? `sync ${steps.join(" and ")}` : "follow your renames"}`,
				]
			: [];
	const rest = left > 0 ? [needAttention(left)] : [];
	return [...would, ...rest].join(", ");
}

function needAttention(count: number): string {
	return `${count} ${count === 1 ? "needs" : "need"} attention`;
}

function plannedPaths(plan: PushPlan): string[] {
	return [
		...plan.edits.map(({ synced }) => synced.path),
		...plan.notes.map(({ path }) => path),
		...plan.moves.map(({ path }) => path),
	];
}

function countNotes(count: number): string {
	return `${count} ${plural("note", count)}`;
}

function countImages(count: number): string {
	return `${count} ${plural("image", count)}`;
}

function viewRef({ did, ...view }: WikiView): string {
	return wikiRef({ ...view, ownerDid: did });
}

function viewLink({ did, ...view }: WikiView): string {
	return wikiLink({ ...view, ownerDid: did });
}

// A blank message is left out, and lichen.wiki then shows its own label, in the reader's language.
async function editMessage(
	{ ask, out }: Context,
	typed: string | boolean | undefined,
): Promise<string | undefined> {
	if (typeof typed === "string") return typed;
	return ask
		? await askUntil(
				ask,
				out,
				"Edit summary, what you changed and why (Enter for none, Ctrl-C to cancel)",
				editSummary,
			)
		: undefined;
}

function editSummary(typed: string): string {
	const problem = checkRevision("", revisionMessage(typed), []);
	if (problem) throw new CliError("usage", describeProblem(problem, "en"));
	return typed;
}
