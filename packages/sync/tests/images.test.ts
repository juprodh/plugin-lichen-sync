import { describe, expect, test } from "bun:test";
import { blobUrl, spaceBlobUrl } from "@lichen-wiki/client/blobs";
import { imageId, unusedImages } from "../src/images.ts";
import { pullWiki } from "../src/pull.ts";
import { applyPush, planPush } from "../src/push.ts";
import { parseSyncState, type WikiState } from "../src/sync-state.ts";
import {
	fakeAppview,
	fakeNote,
	fakePds,
	memoryVault,
	noteUri,
	OWNER,
	png,
	revisionUri,
	SPACE_WIKI,
	spaceNoteUri,
	WIKI,
} from "./fakes.ts";

const PHOTO = png(1);
const CID = await imageId(PHOTO);
const URL = blobUrl(OWNER, CID);
const FILE = `notes/attachments/${CID}.png`;
const OTHER = "did:plc:other";

/** A wiki and the folder it syncs with, `sync` running both sides as the plugin does. */
function world(
	notes: ReturnType<typeof fakeNote>[],
	{
		wiki = WIKI as string,
		served = new Map([[CID, PHOTO]]),
		takesImages = true,
	} = {},
) {
	const pds = fakePds(notes, { takesImages });
	const { vault, files, images } = memoryVault();
	let state: WikiState = {};
	const sync = async ({
		shrink,
	}: {
		shrink?: () => Promise<Uint8Array>;
	} = {}) => {
		const appview = fakeAppview(notes, {
			editors: [OWNER],
			wiki,
			images: new Map([...served, ...pds.images]),
		});
		const before = state;
		const uri = wiki as typeof WIKI;
		const pulled = await pullWiki(appview.client, vault, uri, "notes", state);
		// As data.json or a folder's state file keeps it.
		const kept = parseSyncState({
			[uri]: JSON.parse(JSON.stringify(pulled.state)),
		});
		state = kept[uri] ?? {};
		const plan = await planPush(vault, "notes", state, Boolean(shrink));
		const pushed = await applyPush(
			appview.client,
			pds.client,
			OWNER,
			uri,
			state,
			plan,
			{ attempts: 1, sleep: async () => {} },
			{ vault, ...(shrink ? { shrink } : {}) },
		);
		state = pushed.state;
		return {
			pulled: pulled.report,
			pushed: pushed.report,
			fetched: appview.fetched,
			unused: await unusedImages(vault, "notes", before, state),
		};
	};
	const revisions = () =>
		pds.records.filter((r) => r.collection === "wiki.lichen.noteRevision");
	return { notes, pds, files, images, served, sync, revisions };
}

const withImage = (slug = "a", url = URL) =>
	fakeNote(slug, { content: `Moss ![moss|300](${url}) here` });

describe("images from Lichen", () => {
	test("come in as files the note links to, and no later sync sends anything", async () => {
		const { files, images, sync, revisions } = world([withImage()]);

		const { pulled } = await sync();

		expect(files.get("notes/a.md")).toBe(
			`Moss ![moss|300](attachments/${CID}.png) here`,
		);
		expect(images.get(FILE)).toEqual(PHOTO);
		expect(pulled.images).toBe(1);

		const again = await sync();
		expect(again.fetched).toEqual([]);
		expect(again.pulled.images).toBe(0);
		expect(revisions()).toEqual([]);
	});

	test("come in from a private wiki at its own address", async () => {
		const url = spaceBlobUrl({ authority: OWNER, key: "notes" }, OWNER, CID);
		const note = fakeNote("a", {
			uri: spaceNoteUri("a"),
			content: `![moss](${url})`,
		});
		const { files, images, sync, revisions } = world([note], {
			wiki: SPACE_WIKI,
		});

		await sync();
		await sync();

		expect(files.get("notes/a.md")).toBe(`![moss](attachments/${CID}.png)`);
		expect(images.has(FILE)).toBe(true);
		expect(revisions()).toEqual([]);
	});

	test("come in for a note synced before, an edit made here kept", async () => {
		const { files, sync, notes } = world([withImage()]);
		await sync();
		files.set("notes/a.md", `Moss ![moss|300](${URL}) here, edited`);

		await sync();

		expect(files.get("notes/a.md")).toBe(
			`Moss ![moss|300](attachments/${CID}.png) here, edited`,
		);
		expect(notes[0]?.content).toBe(`Moss ![moss|300](${URL}) here, edited`);
	});

	test("stay linked to lichen.wiki while they can't be downloaded, then come in", async () => {
		const { files, images, served, sync, revisions } = world([withImage()]);
		served.clear();

		const { pulled } = await sync();
		expect(files.get("notes/a.md")).toBe(
			`Moss ![moss|300](https://lichen.wiki${URL}) here`,
		);
		expect(pulled.linkedImages).toEqual(["notes/a.md"]);

		served.set(CID, PHOTO);
		await sync();
		expect(files.get("notes/a.md")).toContain(`(attachments/${CID}.png)`);
		expect(images.has(FILE)).toBe(true);
		expect(revisions()).toEqual([]);
	});

	test("are refused when their bytes are not the ones named", async () => {
		const { images, sync } = world([withImage()], {
			served: new Map([[CID, png(2)]]),
		});
		const { pulled } = await sync();
		expect(images.size).toBe(0);
		expect(pulled.linkedImages).toEqual(["notes/a.md"]);
	});

	test("come back when deleted, and are known when renamed", async () => {
		const { files, images, sync, revisions } = world([withImage()]);
		await sync();
		images.delete(FILE);
		await sync();
		expect(images.has(FILE)).toBe(true);

		images.delete(FILE);
		images.set("notes/attachments/moss.png", PHOTO);
		files.set("notes/a.md", "Moss ![moss|300](attachments/moss.png) here");
		await sync();
		expect(files.get("notes/a.md")).toContain("(attachments/moss.png)");
		expect(images.has(FILE)).toBe(false);
		expect(revisions()).toEqual([]);
	});

	test("keep the uploader each note names for the same image", async () => {
		const theirs = blobUrl(OTHER, CID);
		const { sync, revisions, notes } = world([
			withImage("a"),
			withImage("b", theirs),
			fakeNote("c", { content: `![x](${URL}) ![x](${theirs})` }),
		]);
		await sync();
		await sync();
		expect(revisions()).toEqual([]);
		expect(notes[1]?.content).toContain(theirs);
	});

	test("linked by their lichen.wiki address are no edit", async () => {
		const { sync, revisions } = world([
			withImage("a", `https://lichen.wiki${URL}`),
		]);
		await sync();
		await sync();
		expect(revisions()).toEqual([]);
	});

	test("in code stay text, in both directions", async () => {
		const content = `\`![a](${URL})\` and \`![[photo.png]]\``;
		const { files, sync, revisions } = world([fakeNote("a", { content })]);
		await sync();
		await sync();
		expect(files.get("notes/a.md")).toBe(content);
		expect(revisions()).toEqual([]);
	});

	test("are linked from a subfolder and a conflict copy by a path that reaches them", async () => {
		const { files, notes, sync, images } = world([withImage()]);
		await sync();
		files.set("notes/a.md", `MOSS ![moss|300](attachments/${CID}.png) here`);
		notes[0] = fakeNote("a", {
			content: `Lichen ![moss|300](${URL}) here`,
			head: revisionUri("a-2"),
		});
		const { pulled } = await sync();
		expect(pulled.conflictCopies).toHaveLength(1);
		expect(files.get("notes (conflicts)/a.md")).toBe(
			`MOSS ![moss|300](../notes/attachments/${CID}.png) here`,
		);
		expect([...images.keys()]).toEqual([FILE]);
	});
});

describe("images added here", () => {
	test("are uploaded with their metadata out, the file's own link kept", async () => {
		const { files, images, notes, pds, sync, revisions } = world([
			fakeNote("a"),
		]);
		await sync();
		images.set("photos/my moss.png", png(3, "Secret"));
		files.set("notes/a.md", "a body ![[my moss.png|300]]");

		const { pushed } = await sync();

		const stripped = await imageId(png(3));
		expect(pushed.pushed).toEqual(["notes/a.md"]);
		expect([...pds.images.keys()]).toEqual([stripped]);
		expect(notes[0]?.content).toBe(
			`a body ![my moss|300](${blobUrl(OWNER, stripped)})`,
		);
		expect(revisions()[0]?.record.blobs).toEqual([
			{
				$type: "blob",
				ref: { $link: stripped },
				mimeType: "image/png",
				size: png(3).length,
			},
		]);
		expect(files.get("notes/a.md")).toBe("a body ![[my moss.png|300]]");

		await sync();
		expect(revisions()).toHaveLength(1);
		expect(images.size).toBe(1);
	});

	test("keep their own link when the note changes on Lichen", async () => {
		const { files, images, notes, sync } = world([]);
		images.set("photo.png", png(3, "Secret"));
		files.set("notes/a.md", "one\ntwo ![[photo.png]]\n");
		await sync();
		const [note] = notes;
		if (!note) throw new Error("no note");
		notes[0] = {
			...note,
			content: note.content.replace("one", "ONE"),
			head: revisionUri("a-9"),
		};

		await sync();

		expect(files.get("notes/a.md")).toBe("ONE\ntwo ![[photo.png]]\n");
		expect(images.size).toBe(1);
	});

	test("shown by two new notes are uploaded once and listed by both", async () => {
		const { files, images, sync, revisions, pds } = world([]);
		images.set("photo.png", PHOTO);
		files.set("notes/a.md", "![[photo.png]]");
		files.set("notes/b.md", "b ![](../photo.png)");
		const { pushed } = await sync();
		expect(pushed.created).toEqual(["notes/a.md", "notes/b.md"]);
		expect(pds.images.size).toBe(1);
		expect(revisions().map((r) => r.record.blobs?.length)).toEqual([1, 1]);
	});

	test("of a private wiki go to its own address", async () => {
		const { files, images, notes, sync } = world([], { wiki: SPACE_WIKI });
		images.set("photo.png", PHOTO);
		files.set("notes/a.md", "![[photo.png]]");
		await sync();
		expect(notes[0]?.content).toBe(
			`![photo](${spaceBlobUrl({ authority: OWNER, key: "notes" }, OWNER, CID)})`,
		);
	});

	test("edited in place go up again", async () => {
		const { files, images, sync, notes } = world([]);
		images.set("photo.png", PHOTO);
		files.set("notes/a.md", "![[photo.png]]");
		await sync();
		images.set("photo.png", png(9));
		await sync();
		expect(notes[0]?.content).toContain(await imageId(png(9)));
	});

	test("go up only when added here, never because the text on Lichen names them", async () => {
		const { files, images, sync, notes, pds } = world([
			fakeNote("a", { content: "![[passport.png]] ![x](../passport.png)" }),
		]);
		images.set("passport.png", PHOTO);
		await sync();
		files.set("notes/a.md", `${files.get("notes/a.md")} edited`);
		await sync();

		expect(notes[0]?.content).toBe(
			"![[passport.png]] ![x](../passport.png) edited",
		);
		expect(pds.images.size).toBe(0);
	});
});

describe("a note waits, and says why, when its image", () => {
	async function refused(
		image: Uint8Array | null,
		options: Parameters<typeof world>[1] = {},
	) {
		const { files, images, sync, revisions } = world([fakeNote("a")], options);
		await sync();
		if (image) images.set("photo.png", image);
		files.set("notes/a.md", "edited ![[photo.png]]");
		files.set("notes/b.md", "new ![[photo.png]]");
		const { pushed } = await sync();
		expect(revisions()).toEqual([]);
		expect(pushed.images.map(({ path }) => path)).toEqual([
			"notes/a.md",
			"notes/b.md",
		]);
		return pushed.images[0]?.reason;
	}

	test("is missing", async () => {
		expect(await refused(null)).toContain("No such image");
	});

	test("is no image", async () => {
		expect(await refused(Uint8Array.of(1, 2, 3))).toContain("isn't supported");
	});

	test("is too large", async () => {
		const large = new Uint8Array(3 * 1024 * 1024);
		large.set(PHOTO);
		expect(await refused(large)).toContain("the limit is 2 MB");
	});

	test("takes a login that may upload it", async () => {
		expect(await refused(PHOTO, { takesImages: false })).toContain(
			"Log in again",
		);
	});
});

test("an image too large goes up shrunk where the host can shrink it", async () => {
	const { files, images, pds, sync } = world([]);
	const large = new Uint8Array(3 * 1024 * 1024);
	large.set(PHOTO);
	images.set("photo.png", large);
	files.set("notes/a.md", "![[photo.png]]");

	const { pushed } = await sync({ shrink: async () => PHOTO });

	expect(pushed.created).toEqual(["notes/a.md"]);
	expect([...pds.images.keys()]).toEqual([CID]);
});

describe("unused images", () => {
	test("are the downloads no note shows any more", async () => {
		const { files, sync } = world([withImage()]);
		expect((await sync()).unused).toEqual([]);
		files.set("notes/a.md", "Moss");
		expect((await sync()).unused).toEqual([FILE]);
	});

	test("leave out those edited here, or that a file of the wiki still names", async () => {
		for (const keep of ["edited", "named", "outside"]) {
			const { files, images, sync } = world([withImage()]);
			await sync();
			files.set("notes/a.md", "Moss");
			if (keep === "edited") images.set(FILE, png(8));
			else if (keep === "named")
				files.set("notes (conflicts)/a.md", `![](../x/${CID}.png)`);
			else files.set("journal.md", `![[${CID}.png]]`);
			expect((await sync()).unused).toEqual([]);
		}
	});
});

test("a state saved with no uploads, or broken ones, still reads", () => {
	const note = { path: "a.md", head: "r", base: "" };
	expect(
		parseSyncState({
			w: { [noteUri("a")]: note, b: { ...note, uploads: { x: 1 } } },
		}),
	).toEqual({ w: { [noteUri("a")]: note, b: note } });
});
