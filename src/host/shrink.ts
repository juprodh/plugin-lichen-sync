import { shrinkImage } from "@lichen-wiki/client/shrink-image";

/** Fits an image over Lichen's size limit as lichen.wiki's editor does, or gives it back when nothing fits. */
export async function shrink(
	bytes: Uint8Array<ArrayBuffer>,
): Promise<Uint8Array> {
	const shrunk = await shrinkImage(new File([bytes], "image"));
	return new Uint8Array(await shrunk.arrayBuffer());
}
