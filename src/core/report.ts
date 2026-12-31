import { describeProblem } from "@lichen-wiki/client/problems";
import { plural } from "@lichen-wiki/sync/plural";
import type { PullReport } from "@lichen-wiki/sync/pull";
import type { PushReport } from "@lichen-wiki/sync/push";

/** How far a wiki's sync is; `total` is known on its first. */
export function describeProgress(
	label: string,
	read: number,
	total: number | undefined,
): string {
	const count =
		total === undefined ? notes(read) : `${read} of ${notes(total)}`;
	return `Lichen Sync: syncing ${label}, ${count} read…`;
}

/** One notice for a wiki's sync: what changed, then what needs the user, each on its own line. */
export function describeSync(
	label: string,
	pull: PullReport,
	push: PushReport | null,
): string {
	const updated = pull.written.length + pull.merged.length;
	const pushed = push ? push.pushed.length + push.created.length : 0;
	const counts = [`${notes(updated)} updated`];
	if (pull.deleted.length > 0)
		counts.push(`${notes(pull.deleted.length)} removed`);
	if (pull.images > 0) {
		counts.push(`${pull.images} ${plural("image", pull.images)} downloaded`);
	}
	if (push) counts.push(`${notes(pushed)} synced to Lichen`);
	const lines = [`Lichen Sync: ${label}, ${counts.join(", ")}.`];
	for (const { text, paths } of needsAttention(pull, push)) {
		lines.push(`${text}: ${paths.join(", ")}`);
	}
	for (const { path, problem } of push?.refused ?? []) {
		lines.push(`${path}: ${describeProblem(problem, "en")}`);
	}
	for (const { path, image, reason } of push?.images ?? []) {
		lines.push(`${path}: ${image}: ${reason}`);
	}
	return lines.join("\n");
}

/** What a sync leaves for the user, apart from refused files, each worded with the paths it names. */
function needsAttention(
	pull: PullReport,
	push: PushReport | null,
): { text: string; paths: readonly string[] }[] {
	const found = [
		{
			text: "Edited here and on Lichen at once; your version is in",
			paths: copies(pull.conflictCopies),
		},
		{
			text: "Found without sync state; the earlier text is in",
			paths: copies(pull.recoveredCopies),
		},
		{
			text: "Deleted on Lichen after an edit here; your version is in",
			paths: copies(pull.deletedCopies),
		},
		{ text: "No longer on Lichen, left as is", paths: pull.gone },
		{
			text: "Some images could not be downloaded, sync again to retry",
			paths: pull.linkedImages,
		},
	];
	if (push) {
		found.push(
			{
				text: "Changed on Lichen meanwhile; sync again to merge both versions",
				paths: [...push.behind, ...push.lost],
			},
			{
				text: "Synced, should appear on Lichen soon",
				paths: push.pending,
			},
			{ text: "A note of this wiki already has the title", paths: push.taken },
			{
				text: "Moved or deleted here, still on Lichen",
				paths: push.missing,
			},
			{
				text: "New, held back while a synced file is missing",
				paths: push.heldBack,
			},
		);
	}
	return found.filter(({ paths }) => paths.length > 0);
}

function copies(of: PullReport["conflictCopies"]): string[] {
	return of.map(({ copy }) => copy);
}

function notes(count: number): string {
	return `${count} ${plural("note", count)}`;
}
