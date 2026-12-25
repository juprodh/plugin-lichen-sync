import { expect, test } from "bun:test";
import type { PullReport } from "@lichen-wiki/sync/pull";
import type { PushReport } from "@lichen-wiki/sync/push";
import { describeSync } from "../../src/core/report.ts";

const pull: PullReport = {
	written: ["w/a.md"],
	merged: [],
	conflictCopies: [],
	recoveredCopies: [],
	deleted: [],
	deletedCopies: [],
	gone: [],
	images: 0,
	linkedImages: [],
};

const push: PushReport = {
	pushed: ["w/b.md"],
	created: ["w/c.md"],
	behind: [],
	lost: [],
	pending: [],
	taken: [],
	refused: [],
	images: [],
	moved: [],
	missing: [],
	heldBack: [],
};

test("a pull-only wiki reports what it updated", () => {
	expect(describeSync("Garden", pull, null)).toBe(
		"Lichen Sync: Garden, 1 note updated.",
	);
});

test("a push reports edits and new notes together", () => {
	expect(describeSync("Garden", pull, push)).toBe(
		"Lichen Sync: Garden, 1 note updated, 2 notes synced to Lichen.",
	);
});

test("each thing needing the user gets its own line", () => {
	const text = describeSync("Garden", pull, {
		...push,
		lost: ["w/b.md"],
		refused: [
			{ path: "w/long.md", problem: { code: "noteTitleTooLong", max: 300 } },
		],
	});
	expect(text.split("\n")).toEqual([
		"Lichen Sync: Garden, 1 note updated, 2 notes synced to Lichen.",
		"Changed on Lichen meanwhile; sync again to merge both versions: w/b.md",
		"w/long.md: Title is too long (max 300 characters).",
	]);
});

test("a pull that removed deleted notes says so, and points at an edit it kept", () => {
	const text = describeSync(
		"Garden",
		{
			...pull,
			deleted: ["w/d.md"],
			deletedCopies: [{ path: "w/e.md", copy: "w (conflicts)/e.md" }],
		},
		null,
	);
	expect(text.split("\n")).toEqual([
		"Lichen Sync: Garden, 1 note updated, 1 note removed.",
		"Deleted on Lichen after an edit here; your version is in: w (conflicts)/e.md",
	]);
});
