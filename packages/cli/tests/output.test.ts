import { expect, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { columns } from "../src/columns.ts";
import { Output } from "../src/output.ts";
import { timeAgo } from "../src/time-ago.ts";

function terminal(effects: boolean) {
	const written: string[] = [];
	const writer = { write: (text: string) => written.push(text) };
	const out = new Output({
		stdout: writer,
		stderr: writer,
		json: false,
		color: { stdout: true, stderr: true },
		effects,
		columns: 20,
		width: null,
	});
	return { out, written };
}

test("clears the progress line before printing over it, and once done", async () => {
	const { out, written } = terminal(true);

	out.progress("Reading notes 42/310, a long line");
	await sleep(120);
	out.line("↓ a.md");
	out.done();
	const count = written.length;
	await sleep(120);

	const drawn = stripVTControlCharacters(written[0] ?? "").trim();
	expect(drawn).toEndWith("Reading notes 42/");
	expect(written.slice(-2)).toEqual(["\r\u001B[2K", "↓ a.md\n"]);
	expect(written).toHaveLength(count);
});

test("draws no progress and no link without effects", async () => {
	const { out, written } = terminal(false);

	out.progress("Reading notes");
	await sleep(120);
	out.line(out.link("@a/b", "https://lichen.wiki/@a/b"));

	expect(written).toEqual(["@a/b\n"]);
});

test("a link strips to its text, for a stream without color", () => {
	const link = terminal(true).out.link("@a/b", "https://lichen.wiki/@did:x/b");

	expect(link).toContain("https://lichen.wiki/@did:x/b");
	expect(stripVTControlCharacters(link)).toBe("@a/b");
});

test("lines rows up, cutting the column that gives way to fit the width", () => {
	const row = [
		{ text: "@a/b" },
		{ text: "A rather long wiki name" },
		{ text: "3 notes" },
	];

	expect(columns([row], { width: 30, shrink: 1 })).toEqual([
		"@a/b  A rather long …  3 notes",
	]);
	expect(columns([row])).toEqual(["@a/b  A rather long wiki name  3 notes"]);
});

test("counts a wide character as two cells, and leaves no trailing space", () => {
	const rows = [
		[{ text: "庭" }, { text: "x" }, { text: "" }],
		[{ text: "ab" }, { text: "y" }, { text: "z" }],
	];

	expect(columns(rows)).toEqual(["庭  x", "ab  y  z"]);
});

test("says how long ago, in words", () => {
	const now = Date.parse("2026-01-04T00:00:00Z");

	expect(timeAgo("2026-01-03T23:59:30Z", now)).toBe("just now");
	expect(timeAgo("2026-01-03T21:00:00Z", now)).toBe("3 hours ago");
	expect(timeAgo("2026-01-03T00:00:00Z", now)).toBe("yesterday");
	expect(timeAgo("2025-11-01T00:00:00Z", now)).toBe("2 months ago");
});
