import type { PullReport } from "@lichen-wiki/sync/pull";
import type { PushReport } from "@lichen-wiki/sync/push";

/** Files of one kind a sync leaves to the person: what happened to each, then what to do about them. */
export interface Attention {
	readonly lines: readonly string[];
	readonly hints: readonly string[];
}

/** Worded as `needsAttention` words it for the plugin, with the commands a terminal can run. */
export function attention(
	pulled: PullReport,
	pushed: PushReport,
	{ self, missingLink }: { self: string; missingLink: string },
): Attention[] {
	const each = (
		paths: readonly string[],
		line: string,
		...hints: string[]
	): Attention => ({ lines: paths.map((path) => `${line}: ${path}`), hints });
	const copied = (
		copies: PullReport["conflictCopies"],
		line: string,
		...hints: string[]
	): Attention => ({
		lines: copies.map(
			({ path, copy }) =>
				`${line}: ${path}\n  ${path} now has Lichen's version, yours is in ${copy}`,
		),
		hints,
	});
	const it = pushed.missing.length === 1 ? "it" : "them";
	const merge = `Copy what you need into the note, delete the copy, then run: ${self} sync`;

	return [
		copied(pulled.conflictCopies, "Local and Lichen versions conflict", merge),
		copied(
			pulled.recoveredCopies,
			"A different file already had this note's name",
			merge,
		),
		{
			lines: pulled.deletedCopies.map(
				({ path, copy }) =>
					`Deleted on Lichen, but you had edited it: ${path}\n  Your version is in ${copy}, delete it if you don't need it`,
			),
			hints: [],
		},
		each(
			pulled.linkedImages,
			"Some images could not be downloaded, they link to lichen.wiki for now",
			`Try again: ${self} sync`,
		),
		each(pulled.gone, "No longer on Lichen, the local file is kept"),
		each(
			[...pushed.behind, ...pushed.lost],
			"Not synced, someone just edited it on Lichen",
			`Merge both versions: ${self} sync`,
		),
		each(
			pushed.taken,
			"Not synced, a note on Lichen already has this title",
			`Rename the file, then run: ${self} sync`,
		),
		each(
			pushed.missing,
			"Deleted locally, still on Lichen",
			`Bring ${it} back: ${restoreCommand(self, pushed.missing)}`,
			`Delete ${it} on Lichen too: ${missingLink}`,
		),
		heldBack(pushed, self),
	].filter(({ lines }) => lines.length > 0);
}

function heldBack({ heldBack, missing }: PushReport, self: string): Attention {
	const [gone] = missing.length === 1 ? missing : [];
	return {
		lines: heldBack.map(
			(path) =>
				`Not synced, ${path} may be ${gone ?? "one of the deleted files"} renamed`,
		),
		hints: [
			`If it is, name it ${gone ?? "as before"} again`,
			`If it's a new note, run: ${restoreCommand(self, missing)}`,
		],
	};
}

function restoreCommand(self: string, missing: readonly string[]): string {
	const [only] = missing.length === 1 ? missing : [];
	if (!only) return `${self} restore`;
	return `${self} restore ${/^[\w./-]+$/.test(only) ? only : shellQuoted(only)}`;
}

// A file takes its name from a title anyone on the wiki may write, and the command is there to paste.
function shellQuoted(path: string): string {
	return `'${path.replaceAll("'", "'\\''")}'`;
}
