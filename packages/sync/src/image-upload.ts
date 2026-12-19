import { type Client, ClientResponseError } from "@atcute/client";
import type { Did, ResourceUri } from "@atcute/lexicons/syntax";
import { parseSpaceRecordUri } from "@lichen-wiki/client/at-uri";
import {
	type BlobMetadata,
	type BlobRef,
	blobUrl,
	revisionBlobsFor,
	spaceBlobUrl,
} from "@lichen-wiki/client/blobs";
import { processImage } from "@lichen-wiki/client/image-processing";
import { ImageError, sniffImageType } from "@lichen-wiki/client/images";
import { RECORD_LIMITS } from "@lichen-wiki/client/limits";
import { replaceLocalImages } from "@lichen-wiki/client/local-images";
import { uploadBlob } from "@lichen-wiki/client/pds-write";
import type { AddedImage } from "./images.ts";
import type { Vault } from "./vault.ts";

/** An image that keeps its note from syncing, and why. */
export interface ImageRefusal {
	readonly path: string;
	readonly image: string;
	readonly reason: string;
}

/** Re-encodes an image over Lichen's size limit to fit it, where the host can draw one. */
export type Shrink = (bytes: Uint8Array<ArrayBuffer>) => Promise<Uint8Array>;

/** The image as it is uploaded: its metadata out, and refused as lichen.wiki's editor refuses it. */
function prepare(bytes: Uint8Array) {
	// A type named by no signature is refused by name, as an unsupported one.
	return processImage(bytes, sniffImageType(bytes) ?? "unknown");
}

/** Why Lichen would refuse the image at `path`, or null. */
export async function checkImage(
	vault: Vault,
	path: string,
	shrinks: boolean,
): Promise<string | null> {
	const bytes = (await vault.readBytes(path)) ?? new Uint8Array();
	if (shrinks && bytes.length > RECORD_LIMITS.image.bytes) return null;
	try {
		prepare(bytes);
		return null;
	} catch (err) {
		if (err instanceof ImageError) return err.message;
		throw err;
	}
}

/** Uploads the images of one push to the author's PDS, each once. */
export class ImageUploader {
	private readonly sent = new Map<string, string>();
	private readonly metadata: Record<string, BlobMetadata> = {};
	private readonly urlOf: (cid: string) => string;

	constructor(
		private readonly vault: Vault,
		private readonly pds: Client,
		author: Did,
		wiki: ResourceUri,
		private readonly shrink: Shrink | undefined,
	) {
		const space = parseSpaceRecordUri(wiki)?.space;
		this.urlOf = (cid) =>
			space ? spaceBlobUrl(space, author, cid) : blobUrl(author, cid);
	}

	/** The note's text once its images are uploaded, with the refs its revision lists. */
	async upload(
		path: string,
		content: string,
		images: readonly AddedImage[],
	): Promise<
		| { content: string; blobs: BlobRef[]; uploads: Map<string, string> }
		| { refusal: ImageRefusal }
	> {
		const urls = new Map<string, string>();
		const uploads = new Map<string, string>();
		for (const image of images) {
			try {
				const url = await this.send(image);
				urls.set(image.markup, url);
				uploads.set(image.id, url);
			} catch (err) {
				const reason = refusalReason(err);
				if (!reason) throw err;
				return { refusal: { path, image: image.path, reason } };
			}
		}
		const uploaded = replaceLocalImages(content, ({ alt, markup }) => {
			const url = urls.get(markup);
			return url ? `![${alt}](${url})` : markup;
		});
		return {
			content: uploaded,
			blobs: revisionBlobsFor(uploaded, this.metadata),
			uploads,
		};
	}

	private async send({ id, path }: AddedImage): Promise<string> {
		const sent = this.sent.get(id);
		if (sent) return sent;
		const bytes = Uint8Array.from(
			(await this.vault.readBytes(path)) ?? new Uint8Array(),
		);
		const fits = bytes.length <= RECORD_LIMITS.image.bytes;
		const { data, mimeType } = prepare(
			fits || !this.shrink ? bytes : await this.shrink(bytes),
		);
		const { cid, size } = await uploadBlob(this.pds, data, mimeType);
		this.metadata[cid] = { mimeType, size };
		const url = this.urlOf(cid);
		this.sent.set(id, url);
		return url;
	}
}

function refusalReason(err: unknown): string | null {
	if (err instanceof ImageError) return err.message;
	if (!(err instanceof ClientResponseError)) return null;
	// A session granted before Lichen Sync asked to upload images.
	return err.status === 401 || err.status === 403
		? "Log in again to sync images."
		: `Your account's server refused it: ${err.message}`;
}
