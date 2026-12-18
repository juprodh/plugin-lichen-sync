import { expect, test } from "bun:test";
import { fakePds, fakeWikiAppview, OWNER } from "../../sync/tests/fakes.ts";
import { languageCode } from "../src/language.ts";
import { lichen, signedInAs } from "./terminal.ts";

async function newWiki(
	args: string[],
	answers?: string[],
	options?: Parameters<typeof fakePds>[1],
) {
	const pds = fakePds([], options);
	const result = await lichen(["new", ...args], {
		env: await signedInAs(OWNER),
		appview: fakeWikiAppview(pds).client,
		pds: async () => pds.client,
		...(answers ? { answers } : {}),
	});
	return {
		...result,
		wiki: pds.records[0]?.record,
		uri: pds.records[0]?.uri,
	};
}

test("creates the wiki from options alone, and says how to fill it", async () => {
	const { code, stdout, stderr, wiki } = await newWiki([
		"Garden",
		"notes",
		"--description",
		"What grows where",
		"--language",
		"fr",
	]);

	expect(code).toBe(0);
	expect(wiki).toMatchObject({
		name: "Garden notes",
		description: "What grows where",
		language: "fr",
	});
	expect(stdout).toBe(
		`✓ Created Garden notes: https://lichen.wiki/@${OWNER}/garden-notes\n`,
	);
	expect(stderr).toContain(`lichen sync @${OWNER}/garden-notes`);
});

test("asks a person for what the options left out, offering the address the name gives", async () => {
	const { code, asked, wiki } = await newWiki(
		["--language", "en"],
		["Garden notes", "", "What grows where"],
	);

	expect(code).toBe(0);
	expect(asked).toEqual([
		"Name",
		`Address, fixed once created: lichen.wiki/@${OWNER}/`,
		"Description, one or two sentences (Enter to skip)",
	]);
	expect(wiki).toMatchObject({
		name: "Garden notes",
		description: "What grows where",
	});
});

test("refuses without a name when no one can be asked, writing nothing", async () => {
	const { code, stderr, wiki } = await newWiki([]);

	expect(code).toBe(2);
	expect(stderr).toContain("Wiki name is required.");
	expect(wiki).toBeUndefined();
});

test("says why lichen.wiki would refuse the wiki, exiting 2", async () => {
	const { code, stderr, wiki } = await newWiki([
		"日本の植物",
		"--language",
		"ja",
	]);

	expect(code).toBe(2);
	expect(stderr).toContain("That name can't be turned into an address");
	expect(wiki).toBeUndefined();
});

test("says the wiki is public, then asks again for an answer it cannot take", async () => {
	const { code, asked, stderr, wiki } = await newWiki(
		[],
		["", "Garden notes", "frnch", "french", "!!", "garden"],
	);

	expect(code).toBe(0);
	expect(stderr).toStartWith("Creating a public wiki, anyone can read it");
	expect(stderr).toContain(
		'Warning: "frnch" is not a language, did you mean French?',
	);
	expect(asked).toEqual([
		"Name",
		"Name",
		"Language of its notes, by name or code, as French, fr or pt-BR",
		"Language of its notes, by name or code, as French, fr or pt-BR",
		`Address, fixed once created: lichen.wiki/@${OWNER}/`,
		`Address, fixed once created: lichen.wiki/@${OWNER}/`,
		"Description, one or two sentences (Enter to skip)",
	]);
	expect(wiki).toMatchObject({ name: "Garden notes", language: "fr" });
});

test("creates a private wiki in a space", async () => {
	const { code, stdout, uri, wiki } = await newWiki([
		"Diary",
		"--private",
		"--json",
	]);

	expect(code).toBe(0);
	expect(uri).toStartWith(`at:space/${OWNER}/wiki.lichen.space/diary/`);
	expect(wiki).toMatchObject({ name: "Diary", visibility: "private" });
	expect(JSON.parse(stdout)).toMatchObject({
		visibility: "private",
		seen: true,
	});
});

test("refuses a private wiki the account's server cannot keep private, asking and writing nothing", async () => {
	const { code, asked, stderr, wiki } = await newWiki(
		["--private"],
		["Diary"],
		{
			servesSpaces: false,
		},
	);

	expect(code).toBe(2);
	expect(stderr).toContain("doesn't support private wikis yet");
	expect(asked).toEqual([]);
	expect(wiki).toBeUndefined();
});

test("stops asking when no answer comes", async () => {
	const { code, asked, wiki } = await newWiki([], []);

	expect(code).toBe(2);
	expect(asked).toEqual(["Name", "Name", "Name"]);
	expect(wiki).toBeUndefined();
});

test.each([
	["French", "fr"],
	["Français", "fr"],
	["FR", "fr"],
	["pt_br", "pt-BR"],
	["gsw", "gsw"],
	["frnch", null],
	["two words", null],
	["", null],
])("takes %p for the language %p", (typed, code) => {
	expect(languageCode(typed)).toBe(code);
});

test.each([
	[["A", "--address", "Hello World"], "numbers and hyphens, as hello-world"],
	[["A", "--address", ""], "is not an address"],
	[["A", "--address", "x".repeat(600)], "can't be used as"],
	[["A", "--address", "a", "--address", "b"], "--address is given twice"],
	[["A", "--language", "frnch"], "did you mean French?"],
	[["A", "--language", "klingonese"], "type its name or code"],
	[["A", "--description", "x".repeat(301)], "Description is too long"],
	[["two\nlines"], "must fit on one line"],
	[["@alice.test/garden"], "looks like a wiki's address"],
	[[""], "Wiki name is required"],
])("refuses %p, creating nothing", async (args, reason) => {
	const { code, stderr, wiki } = await newWiki(args);

	expect(code).toBe(2);
	expect(stderr).toContain(reason);
	expect(wiki).toBeUndefined();
});
