import { basename, dirname, join } from "node:path/posix";
import { Client } from "@atcute/client";
import * as v from "@atcute/lexicons/validations";
import { applyDiff } from "@lichen-wiki/client/diff";
import {
	WikiLichenMembership,
	WikiLichenNote,
	WikiLichenNoteRevision,
	WikiLichenNoteSnapshot,
	WikiLichenWiki,
} from "@lichen-wiki/client/lexicons/index";
import { imageId } from "../src/images.ts";
import type { Vault } from "../src/vault.ts";

export const OWNER = "did:plc:owner";
export const WIKI = `at://${OWNER}/wiki.lichen.wiki/notes` as const;

export const SPACE = `at:space/${OWNER}/wiki.lichen.space/notes` as const;
/** The same wiki, private in its owner's space, where its record is keyed `self`. */
export const SPACE_WIKI = `${SPACE}/${OWNER}/wiki.lichen.wiki/self` as const;

export interface FakeNote {
	uri: string;
	slug: string;
	title: string;
	content: string;
	head: string;
	/** The head listNotes reports, when it lags behind getNote's. */
	listedHead?: string;
	deleted?: boolean;
}

export const noteUri = (rkey: string) =>
	`at://${OWNER}/wiki.lichen.note/${rkey}` as const;
export const spaceNoteUri = (rkey: string) =>
	`${SPACE}/${OWNER}/wiki.lichen.note/${rkey}` as const;
export const revisionUri = (rkey: string) =>
	`at://${OWNER}/wiki.lichen.noteRevision/${rkey}` as const;

export const fakeNote = (
	rkey: string,
	fields: Partial<FakeNote> = {},
): FakeNote => ({
	uri: noteUri(rkey),
	slug: rkey,
	title: rkey,
	content: `${rkey} body`,
	head: revisionUri(`${rkey}-1`),
	...fields,
});

const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
const STAMP = "2026-11-16T00:00:00.000Z";

/** Serves the read queries over `notes`, which tests may change between calls. */
export function fakeAppview(
	notes: FakeNote[],
	{
		editors = [] as string[],
		wiki = WIKI as string,
		images = new Map<string, Uint8Array>(),
	} = {},
) {
	const fetched: string[] = [];
	const client = new Client({
		handler: async (pathname) => {
			const url = new URL(pathname, "https://appview.test");
			const param = (name: string) => url.searchParams.get(name) ?? "";
			switch (url.pathname) {
				case "/xrpc/wiki.lichen.getWiki":
					if (
						param("uri") !== wiki &&
						!(param("did") === OWNER && param("slug") === "notes")
					) {
						return json({ error: "NotFound" }, 400);
					}
					return json({
						uri: wiki,
						did: OWNER,
						slug: "notes",
						name: "Notes",
						description: "",
						language: "en",
						noteCount: notes.length,
						createdAt: STAMP,
						updatedAt: STAMP,
						...(param("viewer")
							? {
									viewer: {
										did: param("viewer"),
										canWrite: editors.includes(param("viewer")),
									},
								}
							: {}),
					});
				case "/xrpc/wiki.lichen.listWikis":
					return json({
						wikis: editors.includes(param("did"))
							? [
									{
										uri: wiki,
										did: OWNER,
										slug: "notes",
										name: "Notes",
										description: "",
										language: "en",
										noteCount: notes.length,
										createdAt: STAMP,
										updatedAt: STAMP,
										role: "owner",
									},
								]
							: [],
					});
				case "/xrpc/wiki.lichen.listNotes":
					return json({
						notes: notes
							.filter(
								(note) => !note.deleted || param("includeDeleted") === "true",
							)
							.map((note) => ({
								uri: note.uri,
								slug: note.slug,
								title: note.title,
								latestRevisionUri: note.listedHead ?? note.head,
								updatedAt: STAMP,
								...(note.deleted ? { status: "deleted" } : {}),
							})),
					});
				case "/xrpc/wiki.lichen.getBlob": {
					fetched.push(param("cid"));
					const bytes = images.get(param("cid"));
					if (!bytes || param("wiki") !== wiki) {
						return json({ error: "NotFound" }, 400);
					}
					return new Response(Uint8Array.from(bytes), {
						headers: { "content-type": "image/png" },
					});
				}
				case "/xrpc/wiki.lichen.getNote": {
					fetched.push(param("uri") || param("slug"));
					const note = notes.find((n) =>
						param("uri") ? n.uri === param("uri") : n.slug === param("slug"),
					);
					if (!note) return json({ error: "NotFound" }, 400);
					if (note.deleted) return json({ error: "NoteDeleted" }, 400);
					return json({
						uri: note.uri,
						wiki,
						did: OWNER,
						slug: note.slug,
						title: note.title,
						content: note.content,
						latestRevisionUri: note.head,
						createdAt: STAMP,
						updatedAt: STAMP,
					});
				}
			}
			return json({ error: "MethodNotImplemented" }, 501);
		},
	});
	return { client, fetched };
}

/** Knows a wiki once `pds` holds its record and `polls` lookups went by, as ingest lags the write. */
export function fakeWikiAppview(
	pds: ReturnType<typeof fakePds>,
	{ polls = 0, known = [] as string[] } = {},
) {
	let lookups = 0;
	const client = new Client({
		handler: async (pathname) => {
			const params = new URL(pathname, "https://appview.test").searchParams;
			const slug = params.get("slug");
			const named = slug
				? [
						`at://${OWNER}/wiki.lichen.wiki/${slug}`,
						`at:space/${OWNER}/wiki.lichen.space/${slug}/${OWNER}/wiki.lichen.wiki/self`,
					]
				: [params.get("uri") ?? ""];
			const uri =
				named.find(
					(at) => known.includes(at) || pds.records.some((r) => r.uri === at),
				) ??
				named[0] ??
				"";
			const viewer = params.get("viewer");
			if (!uri.includes("/wiki.lichen.wiki/")) {
				return json({ error: "InvalidRequest" }, 400);
			}
			const written = pds.records.some((r) => r.uri === uri);
			if (viewer && written) lookups++;
			const ingested = written && lookups > polls;
			if (!ingested && !known.includes(uri)) {
				return json({ error: "NotFound" }, 400);
			}
			const isPrivate = uri.startsWith("at:space/");
			const grant = pds.records.find(
				(r) =>
					r.collection === "wiki.lichen.membership" && r.record.wikiRef === uri,
			);
			return json({
				uri,
				did: OWNER,
				slug: uri.split("/").pop(),
				name: "",
				description: "",
				language: "en",
				noteCount: 0,
				createdAt: STAMP,
				updatedAt: STAMP,
				...(viewer
					? {
							viewer: {
								did: viewer,
								canWrite: isPrivate
									? viewer === OWNER
									: grant?.record.memberDid === viewer,
								role: isPrivate ? "owner" : grant?.record.role,
							},
						}
					: {}),
			});
		},
	});
	return { client };
}

const RECORD_SCHEMAS: Record<string, v.BaseSchema> = {
	"wiki.lichen.wiki": WikiLichenWiki.mainSchema,
	"wiki.lichen.membership": WikiLichenMembership.mainSchema,
	"wiki.lichen.note": WikiLichenNote.mainSchema,
	"wiki.lichen.noteRevision": WikiLichenNoteRevision.mainSchema,
	"wiki.lichen.noteSnapshot": WikiLichenNoteSnapshot.mainSchema,
};

/** Each collection's records carry some of these, so all are optional. */
interface WireRecord {
	blobs?: unknown[];
	createdAt?: string;
	description?: string;
	memberDid?: string;
	message?: string;
	role?: string;
	subject?: string;
	visibility?: string;
	wikiRef?: string;
}

interface PdsRecord {
	uri: string;
	collection: string;
	record: WireRecord;
}

interface WriteInput {
	collection: string;
	policy: unknown;
	record: WireRecord;
	repo: string;
	rkey: string;
	skey: string;
	space: string;
	spaceType: string;
	writes: { collection: string; rkey: string; value: WireRecord }[];
}

/**
 * Takes putRecord and applyWrites creates, into a repo or a space, refusing a record its lexicon refuses, and serves getRecord.
 * With `ingest`, records change `notes` as the appview's ingest would. With `servesSpaces`, it opens spaces.
 */
export function fakePds(
	notes: FakeNote[],
	{ ingest = true, servesSpaces = true, takesImages = true } = {},
) {
	const images = new Map<string, Uint8Array>();
	const records: PdsRecord[] = [];
	const opened = new Map<string, unknown>();

	const ingestRevision = ({ uri, record }: PdsRecord, batch: PdsRecord[]) => {
		const revision = v.parse(WikiLichenNoteRevision.mainSchema, record);
		const note = notes.find((n) => n.uri === revision.noteRef);
		if (note && revision.parentRevision === note.head) {
			note.content = applyDiff(note.content, revision.diff);
			note.head = uri;
			return;
		}
		const createdRecord = batch.find((r) => r.uri === revision.noteRef)?.record;
		if (note || !createdRecord) return;
		const created = v.parse(WikiLichenNote.mainSchema, createdRecord);
		if (!notes.some((n) => n.slug === created.slug)) {
			notes.push({
				uri: revision.noteRef,
				slug: created.slug,
				title: created.title,
				content: applyDiff("", revision.diff),
				head: uri,
			});
		}
	};

	/** `repo` is `at://<did>`, or `<space>/<did>` for the author's repo in a space. */
	const take = (
		repo: string,
		writes: Omit<PdsRecord, "uri">[],
		rkeys: string[],
	) => {
		const batch = writes.map((write, i) => ({
			...write,
			uri: `${repo}/${write.collection}/${rkeys[i]}`,
		}));
		const valid = batch.every((r) => {
			const schema = RECORD_SCHEMAS[r.collection];
			return schema !== undefined && v.safeParse(schema, r.record).ok;
		});
		if (!valid) return false;
		records.push(...batch);
		if (ingest) {
			for (const r of batch) {
				if (r.collection === "wiki.lichen.noteRevision")
					ingestRevision(r, batch);
			}
		}
		return true;
	};

	const client = new Client({
		handler: async (pathname, init) => {
			if (pathname.startsWith("/xrpc/com.atproto.repo.listRecords")) {
				const params = new URL(pathname, "https://pds.test").searchParams;
				const prefix = `at://${params.get("repo")}/${params.get("collection")}/`;
				const from = Number(params.get("cursor") ?? 0);
				const to = from + Number(params.get("limit"));
				const listed = records.filter((r) => r.uri.startsWith(prefix));
				return json({
					records: listed
						.slice(from, to)
						.map((r) => ({ uri: r.uri, cid: "bafyfake", value: r.record })),
					...(to < listed.length ? { cursor: String(to) } : {}),
				});
			}
			if (pathname.startsWith("/xrpc/com.atproto.repo.getRecord")) {
				const params = new URL(pathname, "https://pds.test").searchParams;
				const uri = `at://${params.get("repo")}/${params.get("collection")}/${params.get("rkey")}`;
				const found = records.find((r) => r.uri === uri);
				return found
					? json({ uri, value: found.record })
					: json({ error: "RecordNotFound" }, 400);
			}
			if (pathname.startsWith("/xrpc/com.atproto.repo.describeRepo")) {
				const keys = ["atproto", ...(servesSpaces ? ["atproto_kem"] : [])];
				return json({
					handle: "owner.test",
					did: OWNER,
					didDoc: {
						id: OWNER,
						verificationMethod: keys.map((key) => ({
							id: `${OWNER}#${key}`,
							type: "Multikey",
							controller: OWNER,
							publicKeyMultibase: "zFake",
						})),
					},
					collections: [],
					handleIsCorrect: false,
				});
			}
			if (pathname.startsWith("/xrpc/com.atproto.repo.uploadBlob")) {
				if (!takesImages) return json({ error: "ScopeMissingError" }, 403);
				const bytes = new Uint8Array(
					await new Response(init.body).arrayBuffer(),
				);
				const cid = await imageId(bytes);
				images.set(cid, bytes);
				const mimeType = new Headers(init.headers).get("content-type");
				return json({
					blob: {
						$type: "blob",
						ref: { $link: cid },
						mimeType,
						size: bytes.length,
					},
				});
			}
			const input = JSON.parse(String(init.body)) as WriteInput;
			if (
				servesSpaces &&
				pathname.startsWith("/xrpc/com.atproto.space.createSpace")
			) {
				const space = `at:space/${OWNER}/${input.spaceType}/${input.skey}`;
				if (opened.has(space))
					return json({ error: "SpaceAlreadyExists" }, 400);
				opened.set(space, input.policy);
				return json({ uri: space });
			}
			const repo = pathname.startsWith("/xrpc/com.atproto.space.")
				? `${input.space}/${input.repo}`
				: `at://${input.repo}`;
			if (
				pathname.startsWith("/xrpc/com.atproto.repo.putRecord") ||
				pathname.startsWith("/xrpc/com.atproto.space.putRecord")
			) {
				const write = { collection: input.collection, record: input.record };
				if (!take(repo, [write], [input.rkey])) {
					return json({ error: "InvalidRecord" }, 400);
				}
				return json({ uri: "at://fake", cid: "bafyfake" });
			}
			if (
				pathname.startsWith("/xrpc/com.atproto.repo.applyWrites") ||
				pathname.startsWith("/xrpc/com.atproto.space.applyWrites")
			) {
				const writes = input.writes.map((w) => ({
					collection: w.collection,
					record: w.value,
				}));
				const rkeys = input.writes.map((w) => w.rkey);
				if (!take(repo, writes, rkeys)) {
					return json({ error: "InvalidRecord" }, 400);
				}
				return json({});
			}
			return json({ error: "MethodNotImplemented" }, 501);
		},
	});
	return { client, records, opened, images };
}

const PNG_SIGNATURE = [137, 80, 78, 71, 13, 10, 26, 10];

const bytes = (text: string) => [...new TextEncoder().encode(text)];

/** A 1 × 1 PNG, told apart from another by its `seed` and carrying a text chunk when it has `metadata`. */
export function png(seed: number, metadata = ""): Uint8Array<ArrayBuffer> {
	const chunk = (type: string, data: number[]) => {
		const length = [0, 0, 0, data.length];
		const crc = [0, 0, 0, 0];
		return [...length, ...bytes(type), ...data, ...crc];
	};
	return Uint8Array.of(
		...PNG_SIGNATURE,
		...chunk("IHDR", [0, 0, 0, 1, 0, 0, 0, 1, 8, 0, 0, 0, 0]),
		...(metadata ? chunk("tEXt", bytes(metadata)) : []),
		...chunk("IDAT", [seed]),
		...chunk("IEND", []),
	);
}

export function memoryVault(
	files: Record<string, string> = {},
	images = new Map<string, Uint8Array>(),
) {
	const store = new Map(Object.entries(files));
	const vault: Vault = {
		read: async (path) => store.get(path) ?? null,
		write: async (path, content) => {
			store.set(path, content);
		},
		readBytes: async (path) => images.get(path) ?? null,
		writeBytes: async (path, bytes) => {
			images.set(path, bytes);
		},
		find: async (target, from) => {
			const path = join(dirname(from), target);
			if (images.has(path)) return path;
			const named = (file: string) => basename(file) === basename(target);
			return [...images.keys()].find(named) ?? null;
		},
		remove: async (path) => {
			store.delete(path);
			images.delete(path);
		},
		list: async (folder) =>
			[...store.keys()].filter(
				(path) =>
					path.startsWith(folder ? `${folder}/` : "") && path.endsWith(".md"),
			),
	};
	return { vault, files: store, images };
}
