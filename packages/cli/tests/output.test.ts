import { expect, test } from "bun:test";
import { setTimeout as sleep } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { Output } from "../src/output.ts";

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
