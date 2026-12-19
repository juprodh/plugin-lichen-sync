import * as CID from "@atcute/cid";
import {
	IMAGE_ALT,
	isBlobUrl,
	replaceBlobImages,
} from "@lichen-wiki/client/blobs";
import {
	EXTENSION_BY_MIME,
	IMAGE_EXTENSIONS,
	sniffImageType,
} from "@lichen-wiki/client/images";
import {
	fileName,
	outsideCode,
	replaceLocalImages,
} from "@lichen-wiki/client/local-images";
import { normalizeLineEndings } from "@lichen-wiki/client/text";
import { LICHEN_ORIGIN } from "./appview.ts";
import type { SyncedNote, WikiState } from "./sync-state.ts";
import type { Vault } from "./vault.ts";

/** A blob's address in a note's text: who uploaded it, and the hash of its bytes. */
export interface Blob {
	readonly did: string;
	readonly cid: string;
}

/** An image added to a note file, that Lichen does not have. */
export interface AddedImage {
	readonly path: string;
	readonly id: string;
	/** As the file writes it. */
	readonly markup: string;
}

/** A note file, read as Lichen would store it. */
export interface NoteFile {
	/** Its text, each image Lichen has at its `/blob/…` address. */
	readonly text: string;
	/** Its text as it is in the file. */
	readonly raw: string;
	/** How the file writes each image it finds here, by how `text` does. */
	readonly shown: ReadonlyMap<string, string>;
	readonly added: readonly AddedImage[];
	/** Images added to the file and not found here, as the file writes them. */
	readonly missing: readonly string[];
}

const MARKDOWN_IMAGE = new RegExp(
	String.raw`!\[(${IMAGE_ALT})\]\(([^)\s]+)\)`,
	"g",
);

/** `text` with images linked to lichen.wiki at their `/blob/…` address, as its editor writes them. */
export function siteImages(text: string): string {
	return outsideCode(text, (part) =>
		part.replace(MARKDOWN_IMAGE, (markup, alt: string, href: string) => {
			const path = href.startsWith(LICHEN_ORIGIN)
				? href.slice(LICHEN_ORIGIN.length)
				: "";
			return isBlobUrl(path) ? `![${alt}](${path})` : markup;
		}),
	);
}

/**
 * An image file's id: the CID a PDS gives its bytes.
 * @internal
 */
export async function imageId(bytes: Uint8Array): Promise<string> {
	return CID.toString(await CID.create(CID.CODEC_RAW, bytes));
}

/** The state of a note synced at `head`, with those of `uploads` its text shows. */
export function syncedNote(
	path: string,
	head: string,
	base: string,
	uploads: ReadonlyMap<string, string>,
): SyncedNote {
	const shown = new Set(imagesOf(base).map(({ url }) => url));
	const kept = [...uploads].filter(
		([id, url]) => shown.has(url) && !url.endsWith(`/${id}`),
	);
	return {
		path,
		head,
		base,
		...(kept.length > 0 ? { uploads: Object.fromEntries(kept) } : {}),
	};
}

/** Every file that became an image of these notes, by its id. */
export function uploadsOf(known: WikiState): Map<string, string> {
	return new Map(
		Object.values(known).flatMap(({ uploads }) =>
			Object.entries(uploads ?? {}),
		),
	);
}

/** Whether `text` shows an image Lichen serves. */
export function hasImages(text: string): boolean {
	return imagesOf(text).length > 0;
}

interface ShownBlob extends Blob {
	readonly url: string;
	readonly markup: string;
}

function imagesOf(text: string): ShownBlob[] {
	const images: ShownBlob[] = [];
	outsideCode(text, (part) =>
		replaceBlobImages(part, (image, alt) => {
			images.push({ ...image, markup: `![${alt}](${image.url})` });
			return "";
		}),
	);
	return images;
}

/** Reads and writes the notes of the wiki synced into `folder`, their images as files here and as blobs on Lichen. */
export class NoteImages {
	/** Images brought in, or with no `download`, those a sync would bring in. */
	brought = 0;
	/** Files left with an image linked to lichen.wiki, since it could not be downloaded. */
	readonly linked = new Set<string>();
	readonly uploads: Map<string, string>;
	private readonly urls = new Map<string, string>();
	private readonly ids = new Map<string, string>();
	private readonly files = new Map<string, string | null>();

	constructor(
		private readonly vault: Vault,
		private readonly folder: string,
		known: WikiState,
		/** Null leaves images that are not here linked to lichen.wiki. */
		private readonly download: ((image: Blob) => Promise<Uint8Array>) | null,
	) {
		this.uploads = uploadsOf(known);
		for (const { base } of Object.values(known)) {
			for (const { cid, url } of imagesOf(base)) this.urls.set(cid, url);
		}
	}

	/** The note file at `path`, or null. `texts` are the note's on Lichen: what they show is not added here. */
	async read(
		path: string,
		...texts: readonly string[]
	): Promise<NoteFile | null> {
		const content = await this.vault.read(path);
		if (content === null) return null;
		const raw = normalizeLineEndings(content);
		// The first one shown wins, as in the links toFile writes.
		const own = new Map(
			texts
				.flatMap(imagesOf)
				.reverse()
				.map(({ cid, url }) => [cid, url]),
		);

		const targets = new Map<string, string>();
		replaceLocalImages(raw, ({ target, markup }) => {
			targets.set(markup, target);
			return markup;
		});
		const urls = new Map<string, string>();
		const added: AddedImage[] = [];
		const missing: string[] = [];
		const here = new Set<string>();
		for (const [markup, target] of targets) {
			// Lichen's text can name a file here too: uploading it would let any editor take one.
			if (texts.some((text) => text.includes(markup))) continue;
			const file = await this.vault.find(target, path);
			// A deleted download is still the image its name says.
			const id = file ? await this.idOf(file) : stemOf(target);
			const url = own.get(id) ?? this.uploads.get(id) ?? this.urls.get(id);
			if (file) here.add(markup);
			if (url) urls.set(markup, url);
			else if (file) added.push({ path: file, id, markup });
			else missing.push(markup);
		}

		const shown = new Map<string, string>();
		const text = replaceLocalImages(siteImages(raw), ({ alt, markup }) => {
			const url = urls.get(markup);
			if (!url) return markup;
			const stored = `![${alt}](${url})`;
			if (here.has(markup)) shown.set(stored, markup);
			return stored;
		});
		return { text, raw, shown, added, missing };
	}

	/** Writes `text` to the note file at `path`, each image as `shown` writes it, or downloaded. */
	async write(path: string, text: string, shown?: NoteFile["shown"]) {
		await this.vault.write(path, await this.toFile(path, text, shown));
	}

	/** Brings in the images `file` still links to lichen.wiki, or whose files are gone. */
	async refresh(path: string, file: NoteFile): Promise<void> {
		const updated = await this.toFile(path, file.text, file.shown);
		if (updated !== file.raw) await this.vault.write(path, updated);
	}

	private async toFile(
		path: string,
		text: string,
		shown: NoteFile["shown"] = new Map(),
	): Promise<string> {
		const links = new Map<string, string>();
		const taken = new Map<string, string>();
		for (const { did, cid, url, markup } of imagesOf(text)) {
			// Two uploads of one image share a file, which can stand for only one of them.
			const isFirst = (taken.get(cid) ?? url) === url;
			taken.set(cid, taken.get(cid) ?? url);
			if (shown.has(markup)) continue;
			const file = isFirst ? await this.fileOf({ did, cid }, path) : null;
			links.set(url, file ? relativeLink(path, file) : LICHEN_ORIGIN + url);
		}
		return outsideCode(text, (part) =>
			replaceBlobImages(
				part,
				({ url }, alt) =>
					shown.get(`![${alt}](${url})`) ?? `![${alt}](${links.get(url)})`,
			),
		);
	}

	/** The image's file, downloaded when missing; null when it can't be. */
	private async fileOf(image: Blob, note: string): Promise<string | null> {
		const { cid } = image;
		let file = this.files.get(cid);
		if (file === undefined) {
			file = (await this.find(cid, note)) ?? (await this.bringIn(image));
			this.files.set(cid, file);
		}
		if (file === null && this.download) this.linked.add(note);
		return file;
	}

	private async find(cid: string, note: string): Promise<string | null> {
		for (const extension of IMAGE_EXTENSIONS) {
			const file = await this.vault.find(cid + extension, note);
			if (file) return file;
		}
		return null;
	}

	private async bringIn(image: Blob): Promise<string | null> {
		if (!this.download) {
			this.brought++;
			return null;
		}
		let bytes: Uint8Array;
		try {
			bytes = await this.download(image);
		} catch {
			return null;
		}
		const type = sniffImageType(bytes);
		if (!type || (await imageId(bytes)) !== image.cid) return null;
		const file = attachmentPath(
			this.folder,
			image.cid + EXTENSION_BY_MIME[type],
		);
		await this.vault.writeBytes(file, bytes);
		this.brought++;
		return file;
	}

	private async idOf(path: string): Promise<string> {
		let id = this.ids.get(path);
		if (id === undefined) {
			id = await imageId(
				(await this.vault.readBytes(path)) ?? new Uint8Array(),
			);
			this.ids.set(path, id);
		}
		return id;
	}
}

/** Downloads no note shows since the sync began from `before`, unchanged since they came in. */
export async function unusedImages(
	vault: Vault,
	folder: string,
	before: WikiState,
	after: WikiState,
): Promise<string[]> {
	const cidsOf = (state: WikiState) =>
		new Set(
			Object.values(state).flatMap(({ base }) =>
				imagesOf(base).map(({ cid }) => cid),
			),
		);
	const still = cidsOf(after);
	const dropped = [...cidsOf(before)].filter((cid) => !still.has(cid));
	if (dropped.length === 0) return [];

	// The whole vault, since a note outside the wiki may show one too.
	const paths = await vault.list("");
	const texts = await Promise.all(paths.map((path) => vault.read(path)));
	const unused: string[] = [];
	for (const cid of dropped) {
		if (texts.some((text) => text?.includes(cid))) continue;
		for (const extension of IMAGE_EXTENSIONS) {
			const file = attachmentPath(folder, cid + extension);
			const bytes = await vault.readBytes(file);
			if (bytes && (await imageId(bytes)) === cid) unused.push(file);
		}
	}
	return unused;
}

// As a lichen.wiki export lays them out.
function attachmentPath(folder: string, name: string): string {
	return folder ? `${folder}/attachments/${name}` : `attachments/${name}`;
}

function stemOf(path: string): string {
	return fileName(path).replace(/\.[^.]+$/, "");
}

/** The file at `to` as a markdown link in the note at `from`. */
function relativeLink(from: string, to: string): string {
	const base = from.split("/").slice(0, -1);
	const path = to.split("/");
	let shared = 0;
	while (shared < base.length && base[shared] === path[shared]) shared++;
	return [...base.slice(shared).map(() => ".."), ...path.slice(shared)]
		.map((part) =>
			encodeURIComponent(part).replace(/[()]/g, (bracket) =>
				bracket === "(" ? "%28" : "%29",
			),
		)
		.join("/");
}
