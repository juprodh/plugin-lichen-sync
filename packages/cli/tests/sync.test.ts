import { expect, test } from "bun:test";
import {
	mkdir,
	mkdtemp,
	readdir,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { blobUrl } from "@lichen-wiki/client/blobs";
import { imageId } from "@lichen-wiki/sync/images";
import {
	fakeAppview,
	fakeNote,
	fakePds,
	OWNER,
	png,
	revisionUri,
	SPACE_WIKI,
	WIKI,
} from "../../sync/tests/fakes.ts";
import { lichen, signedInAs } from "./terminal.ts";

const WIKI_REF = `@${OWNER}/notes`;

async function setUp({
	signedIn = true,
	editor = true,
	wiki = WIKI as string,
	images = new Map<string, Uint8Array>(),
} = {}) {
	const notes = [fakeNote("a"), fakeNote("b")];
	const pds = fakePds(notes);
	const appview = fakeAppview(notes, {
		editors: editor ? [OWNER] : [],
		wiki,
		images,
	});
	const folder = await mkdtemp(join(tmpdir(), "lichen-folder-"));
	const env = signedIn
		? await signedInAs(OWNER)
		: { XDG_CONFIG_HOME: "/nowhere" };
	const run =
		(command: string) =>
		(args: string[], extra: { answers?: string[]; cwd?: string } = {}) =>
			lichen([command, ...args], {
				env,
				cwd: folder,
				appview: appview.client,
				pds: async () => pds.client,
				...extra,
			});
	const sync = run("sync");
	const status = run("status");
	const file = (path: string) => readFile(join(folder, path), "utf8");
	const revisions = () =>
		pds.records.filter((r) => r.collection === "wiki.lichen.noteRevision");
	const restore = run("restore");
	return { folder, sync, status, restore, file, revisions, notes, pds };
}

test("links a folder to the wiki it names, bringing in its notes", async () => {
	const { sync, file } = await setUp({ signedIn: false });

	const { code, stdout } = await sync([WIKI_REF]);

	expect(code).toBe(0);
	expect(await file("a.md")).toBe("a body");
	expect(await file("b.md")).toBe("b body");
	expect(
		(JSON.parse(await file(".lichen/state.json")) as { wiki: string }).wiki,
	).toBe(WIKI);
	expect(stdout).toContain("↓ a.md");
	expect(stdout).toContain(`✓ 2 in · ${WIKI_REF}\n`);
});

test("publishes edits and new files, hidden ones aside, with the message given, then matches", async () => {
	const { folder, sync, revisions } = await setUp();
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "a body, edited");
	await writeFile(join(folder, "Getting Started.md"), "hello");
	await mkdir(join(folder, ".obsidian"));
	await writeFile(join(folder, ".obsidian", "hidden.md"), "not a note");

	const { code, stdout } = await sync(["-m", "Planting notes"]);

	expect(code).toBe(0);
	expect(stdout).toContain("↑ a.md\n");
	expect(stdout).toContain("↑ Getting Started.md (new)");
	expect(revisions().map((r) => r.record.message)).toEqual([
		"Planting notes",
		"Planting notes",
	]);
	expect((await sync([])).code).toBe(0);
	expect(revisions()).toHaveLength(2);
});

test("lists what it publishes and asks a person for the message", async () => {
	const { folder, sync, revisions } = await setUp();
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "a body, edited");
	await writeFile(join(folder, "new.md"), "hello");

	const { asked, stderr } = await sync([], { answers: ["Planting notes"] });

	expect(stderr).toContain("~ a.md");
	expect(stderr).toContain("+ new.md");
	expect(asked).toEqual([
		"Edit summary, what you changed and why (Enter for none, Ctrl-C to cancel)",
	]);
	expect(revisions().map((r) => r.record.message)).toEqual([
		"Planting notes",
		"Planting notes",
	]);
});

test("publishes with no message when no one can be asked", async () => {
	const { folder, sync, revisions } = await setUp();
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "a body, edited");

	expect((await sync([])).code).toBe(0);
	expect(revisions().map((r) => r.record.message)).toEqual([undefined]);
});

test("refuses a message lichen.wiki would drop, publishing nothing", async () => {
	const { folder, sync, revisions } = await setUp();
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "a body, edited");

	const { code, stderr } = await sync(["-m", "x".repeat(1025)]);

	expect(code).toBe(2);
	expect(stderr).toContain("Edit summary is too long");
	expect(revisions()).toEqual([]);
});

test("keeps edits it cannot publish, and says why, exiting 1", async () => {
	for (const [setup, reason] of [
		[{ signedIn: false }, "lichen login"],
		[{ editor: false }, "you can't edit"],
	] as const) {
		const { folder, sync, revisions, file } = await setUp(setup);
		await sync([WIKI_REF]);
		await writeFile(join(folder, "a.md"), "a body, edited");

		const { code, stdout } = await sync([]);

		expect(code).toBe(1);
		expect(stdout).toContain(reason);
		expect(await file("a.md")).toBe("a body, edited");
		expect(revisions()).toEqual([]);
	}
});

test("removes a note deleted on lichen.wiki, and keeps an edit to one as a copy", async () => {
	const { folder, sync, file, notes } = await setUp({ signedIn: false });
	await sync([WIKI_REF]);
	await writeFile(join(folder, "b.md"), "b body, edited");
	for (const note of notes) note.deleted = true;

	const { code, stdout } = await sync([]);

	expect(code).toBe(1);
	expect(stdout).toContain("✗ a.md (deleted on Lichen)");
	expect(stdout).toContain("Your version is in Lichen conflicts/b.md");
	expect(file("a.md")).rejects.toThrow();
	expect(file("b.md")).rejects.toThrow();
	expect(await file("Lichen conflicts/b.md")).toBe("b body, edited");
	expect((await sync([])).code).toBe(0);
});

test("links a folder to a wiki in a space by its owner and slug", async () => {
	const { sync, file } = await setUp({ wiki: SPACE_WIKI });

	expect((await sync([WIKI_REF])).code).toBe(0);
	expect(
		(JSON.parse(await file(".lichen/state.json")) as { wiki: string }).wiki,
	).toBe(SPACE_WIKI);
});

test("finds the linked folder from a subfolder, and keeps it to its wiki", async () => {
	const { folder, sync } = await setUp({ signedIn: false });
	await sync([WIKI_REF]);
	const sub = join(folder, "drafts");
	await mkdir(sub);

	expect((await sync([], { cwd: sub })).code).toBe(0);
	const other = await sync([`@${OWNER}/elsewhere`], { cwd: sub });
	expect(other.code).toBe(2);
	expect(other.stderr).toContain(`already syncs with ${WIKI_REF}`);
});

test("asks a person which wiki an unlinked folder syncs with, offering theirs", async () => {
	const { sync, file } = await setUp();

	const { code, stderr, asked } = await sync([], { answers: ["1"] });

	expect(code).toBe(0);
	expect(stderr).toContain(`1. ${WIKI_REF}  Notes`);
	expect(asked).toHaveLength(1);
	expect(
		(JSON.parse(await file(".lichen/state.json")) as { wiki: string }).wiki,
	).toBe(WIKI);
});

test("links no folder unasked", async () => {
	const { sync, folder } = await setUp();

	const unnamed = await sync([]);
	expect(unnamed.code).toBe(2);
	expect(unnamed.stderr).toContain("lichen sync @owner/wiki");

	const fromRoot = await sync([WIKI_REF], { cwd: "/" });
	expect(fromRoot.code).toBe(2);
	expect(fromRoot.stderr).toContain("not in /");

	expect(readFile(join(folder, ".lichen/state.json"))).rejects.toThrow();
});

test("exits 1 while a synced file is missing, naming it", async () => {
	const { folder, sync } = await setUp();
	await sync([WIKI_REF]);
	await rm(join(folder, "a.md"));

	const { code, stdout } = await sync([]);

	expect(code).toBe(1);
	expect(stdout).toContain(
		`Warning: Deleted locally, still on Lichen: a.md\nHint: Bring it back: lichen restore a.md\nHint: Delete it on Lichen too: https://lichen.wiki/${WIKI_REF}/a\n`,
	);
	expect(stdout).toContain("! 1 needs attention");
});

test("status shows both ways, changing neither the folder nor the wiki", async () => {
	const { folder, sync, status, file, revisions, notes } = await setUp();
	await sync([WIKI_REF]);
	const state = await file(".lichen/state.json");
	Object.assign(notes[0] ?? {}, {
		content: "a body, remote",
		head: revisionUri("a-2"),
	});
	await writeFile(join(folder, "b.md"), "b body, edited");
	await writeFile(join(folder, "new.md"), "hello");

	const { code, stdout } = await status([], { answers: [] });

	expect(code).toBe(1);
	expect(stdout).toEndWith(
		"\n\n↓ a.md\n~ b.md\n+ new.md\nWould sync 1 note from Lichen and 2 notes to Lichen\n",
	);
	expect(await file("a.md")).toBe("a body");
	expect(await file(".lichen/state.json")).toBe(state);
	expect(revisions()).toEqual([]);
});

test("status heads the comparison with the wiki, the folder and what the account may do", async () => {
	for (const [options, access] of [
		[{}, "can edit"],
		[{ editor: false }, "can read"],
		[{ signedIn: false }, "log in to edit"],
	] as const) {
		const { sync, status } = await setUp(options);
		await sync([WIKI_REF]);

		const { code, stdout } = await status([]);

		expect(code).toBe(0);
		expect(stdout).toStartWith(`Notes ${WIKI_REF}\n\nfolder  `);
		expect(stdout).toEndWith(
			`\nnotes   2\naccess  ${access}\n\n✓ In sync · ${WIKI_REF}\n`,
		);
	}
});

test("status in an unlinked folder points at sync, leaving the folder empty", async () => {
	const { folder, status } = await setUp({ signedIn: false });

	const { code, stderr } = await status([]);

	expect(code).toBe(2);
	expect(stderr).toContain("lichen sync @owner/wiki");
	expect(await readdir(folder)).toEqual([]);
});

test("status merges before it plans, as a sync does", async () => {
	const { folder, sync, status, file, notes } = await setUp();
	Object.assign(notes[0] ?? {}, { content: "one\n\ntwo\n\nthree\n" });
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "one\n\ntwo\n\nthree, here\n");
	Object.assign(notes[0] ?? {}, {
		content: "one, there\n\ntwo\n\nthree\n",
		head: revisionUri("a-2"),
	});

	const { stdout } = await status([]);

	expect(stdout).toContain("↓ a.md (merged with your edits)");
	expect(stdout).toContain("~ a.md");
	expect(await file("a.md")).toBe("one\n\ntwo\n\nthree, here\n");
});

test("status names a title the wiki already holds, even a deleted note's", async () => {
	const { folder, sync, status, notes } = await setUp();
	await sync([WIKI_REF]);
	notes.push(fakeNote("gone", { deleted: true }));
	await writeFile(join(folder, "Gone.md"), "again");

	const { stdout } = await status([]);

	expect(stdout).not.toContain("+ Gone.md");
	expect(stdout).toContain("already has this title: Gone.md");
	expect(stdout).toEndWith("\n1 needs attention\n");
});

test("status shows a rename, and exits 0 once nothing is left to do", async () => {
	const { folder, sync, status } = await setUp();
	await sync([WIKI_REF]);
	expect((await status([])).code).toBe(0);
	await rename(join(folder, "a.md"), join(folder, "c.md"));

	const { code, stdout } = await status([]);

	expect(code).toBe(1);
	expect(stdout).toContain("→ a.md → c.md");
});

test("under --json, says why edits stay unpublished, and which", async () => {
	const { folder, sync } = await setUp({ signedIn: false });
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "a body, edited");

	const { code, stdout } = await sync(["--json"]);

	expect(code).toBe(1);
	expect(JSON.parse(stdout)).toMatchObject({
		matches: false,
		blocked: { code: "not-logged-in", paths: ["a.md"] },
	});
});

test("names a wiki lichen.wiki does not show, offering a sign-in only when signed out", async () => {
	for (const signedIn of [true, false]) {
		const { sync } = await setUp({ signedIn });

		const { code, stdout } = await sync([`@${OWNER}/elsewhere`, "--json"]);

		expect(code).toBe(2);
		const { error } = JSON.parse(stdout);
		expect(error.code).toBe("wiki-not-found");
		expect(error.message.includes("lichen login")).toBe(!signedIn);
	}
});

test("says where each version of a conflicting note is", async () => {
	const { folder, sync, file, notes } = await setUp();
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "mine");
	Object.assign(notes[0] ?? {}, {
		content: "theirs",
		head: revisionUri("a-2"),
	});

	const { code, stdout } = await sync([]);

	expect(code).toBe(1);
	expect(stdout).toContain(
		"Warning: Local and Lichen versions conflict: a.md\n  a.md now has Lichen's version, yours is in Lichen conflicts/a.md\n",
	);
	expect(await file("a.md")).toBe("theirs");
});

test("holds back a new file that may be a missing one renamed", async () => {
	const { folder, sync } = await setUp();
	await sync([WIKI_REF]);
	await rm(join(folder, "a.md"));
	await writeFile(join(folder, "c.md"), "a body, edited");

	const { stdout } = await sync([]);

	expect(stdout).toContain(
		"Warning: Not synced, c.md may be a.md renamed\nHint: If it is, name it a.md again\nHint: If it's a new note, run: lichen restore a.md\n",
	);
});

test("takes a message's loose words for missing quotes", async () => {
	const { sync, revisions } = await setUp();

	const { code, stderr } = await sync(["-m", "Plant", "the", "notes"]);

	expect(code).toBe(2);
	expect(stderr).toBe(
		'Error: The message needs quotes: lichen sync -m "Plant the notes"\n',
	);
	expect(revisions()).toEqual([]);
});

test("refuses a wrong argument before touching the folder", async () => {
	const { folder, sync } = await setUp();
	for (const [args, reason] of [
		[[""], '"" is not a wiki'],
		[["@a.test"], "see their wikis: lichen list @a.test"],
		[[WIKI_REF, "-m", "x".repeat(1025)], "Edit summary is too long"],
		[[WIKI_REF, "-m", "a", "-m", "b"], "--message is given twice"],
	] as const) {
		const { code, stderr } = await sync([...args]);
		expect(code).toBe(2);
		expect(stderr).toContain(reason);
	}
	expect(await readdir(folder)).toEqual([]);
});

test("asks again for an edit summary that is too long", async () => {
	const { folder, sync, revisions } = await setUp();
	await sync([WIKI_REF]);
	await writeFile(join(folder, "a.md"), "a body, edited");

	const { stderr } = await sync([], {
		answers: ["x".repeat(1025), "Planting notes"],
	});

	expect(stderr).toContain("Warning: Edit summary is too long");
	expect(revisions().map((r) => r.record.message)).toEqual(["Planting notes"]);
});

test("quotes a file's name in a command to paste, whatever its title holds", async () => {
	const { folder, sync, notes } = await setUp();
	notes.push(fakeNote("x", { title: "It's $(touch pwned)" }));
	await sync([WIKI_REF]);
	await rm(join(folder, "It's $(touch pwned).md"));

	const { stdout } = await sync([]);

	expect(stdout).toContain("lichen restore 'It'\\''s $(touch pwned).md'\n");
});

test("brings in the images of notes, after status counts them, and links them offline once deleted", async () => {
	const photo = png(1);
	const cid = await imageId(photo);
	const { folder, sync, status, restore, file, notes, revisions } = await setUp(
		{ images: new Map([[cid, photo]]) },
	);
	await sync([WIKI_REF]);
	notes[0] = fakeNote("a", {
		content: `![moss](${blobUrl(OWNER, cid)})`,
		head: revisionUri("a-2"),
	});

	const preview = await status([]);
	expect(preview.code).toBe(1);
	expect(preview.stdout).toContain(
		"1 note from Lichen and 1 image from Lichen",
	);
	expect(readdir(join(folder, "attachments"))).rejects.toThrow();

	const { code, stdout } = await sync([]);
	expect(code).toBe(0);
	expect(stdout).toContain("↓ 1 image");
	expect(await file("a.md")).toBe(`![moss](attachments/${cid}.png)`);
	expect(
		new Uint8Array(await readFile(join(folder, "attachments", `${cid}.png`))),
	).toEqual(photo);
	expect((await status([])).code).toBe(0);

	await rm(join(folder, "a.md"));
	await restore([]);
	expect(await file("a.md")).toBe(`![moss](attachments/${cid}.png)`);
	await rm(join(folder, "a.md"));
	await rm(join(folder, "attachments"), { recursive: true });
	await restore([]);
	expect(await file("a.md")).toBe(
		`![moss](https://lichen.wiki${blobUrl(OWNER, cid)})`,
	);
	expect((await sync([])).code).toBe(0);
	expect(await file("a.md")).toBe(`![moss](attachments/${cid}.png)`);
	expect(revisions()).toEqual([]);

	await writeFile(join(folder, "a.md"), "no image");
	expect((await sync([])).stdout).toContain(
		`No note shows attachments/${cid}.png any more`,
	);
	expect(await readdir(join(folder, "attachments"))).toEqual([`${cid}.png`]);
});

test("uploads the images a file shows, by path or by name, and none from outside the folder", async () => {
	const { folder, sync, file, notes, pds } = await setUp();
	await sync([WIKI_REF]);
	await mkdir(join(folder, "drafts"));
	await mkdir(join(folder, "pictures"));
	await writeFile(join(folder, "pictures", "one moss.png"), png(1));
	await writeFile(join(folder, "pictures", "two.png"), png(2));
	const text = "![one](../pictures/one%20moss.png) ![[two.png|200]]";
	await writeFile(join(folder, "drafts", "c.md"), text);

	expect((await sync([])).code).toBe(0);
	expect(pds.images.size).toBe(2);
	expect(notes.find((note) => note.title === "c")?.content).toBe(
		`![one](${blobUrl(OWNER, await imageId(png(1)))}) ![two|200](${blobUrl(OWNER, await imageId(png(2)))})`,
	);
	expect(await file("drafts/c.md")).toBe(text);

	const outside = `${folder}-secret.png`;
	await writeFile(outside, png(3));
	await writeFile(
		join(folder, "a.md"),
		`![x](../${outside.slice(outside.lastIndexOf("/") + 1)})`,
	);
	const { code, stdout } = await sync([]);
	expect(code).toBe(1);
	expect(stdout).toContain("No such image here");
	expect(pds.images.size).toBe(2);
});

test("reads a folder linked before it kept uploaded images", async () => {
	const { folder, sync, file } = await setUp();
	await sync([WIKI_REF]);
	const state = JSON.parse(await file(".lichen/state.json"));
	await writeFile(
		join(folder, ".lichen", "state.json"),
		JSON.stringify({ ...state, version: 1 }),
	);
	expect((await sync([])).code).toBe(0);
});
