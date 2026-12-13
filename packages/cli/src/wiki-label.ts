import type { Did } from "@atcute/lexicons/syntax";
import { LICHEN_ORIGIN } from "@lichen-wiki/sync/appview";

interface Addressed {
	readonly ownerHandle?: string | null | undefined;
	readonly ownerDid: Did;
	readonly slug: string;
}

/** The `@owner/wiki` that `lichen sync` takes. */
export function wikiRef({ ownerHandle, ownerDid, slug }: Addressed): string {
	return `@${ownerHandle ?? ownerDid}/${slug}`;
}

export function wikiLink(wiki: Addressed): string {
	return `${LICHEN_ORIGIN}/${wikiRef(wiki)}`;
}
