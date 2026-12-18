import { type Client, ok } from "@atcute/client";
import {
	type DidDocument,
	getAtprotoKemVerificationMaterial,
} from "@atcute/identity";
import type { Did, ResourceUri } from "@atcute/lexicons/syntax";
import { ownWikiSpace } from "@lichen-wiki/client/at-uri";
import { checkNewWiki } from "@lichen-wiki/client/check";
import { COLLECTIONS } from "@lichen-wiki/client/collections";
import { wikiDescription } from "@lichen-wiki/client/fields";
import { WikiLichenWiki } from "@lichen-wiki/client/lexicons/index";
import { getRecordValue } from "@lichen-wiki/client/pds-read";
import { applyCreates, createWikiSpace } from "@lichen-wiki/client/pds-write";
import type { Problem } from "@lichen-wiki/client/problems";
import {
	newWikiWrites,
	type WikiRecordFields,
} from "@lichen-wiki/client/writes";
import { getWiki } from "./appview.ts";
import { pollUntil, type WaitOptions } from "./wait.ts";
import type { WikiChoice } from "./wiki-search.ts";

export interface NewWikiFields {
	readonly name: string;
	/** "" takes the address from the name. */
	readonly slug: string;
	readonly language: string;
	readonly description?: string;
	/** In a space only its members read; public otherwise. */
	readonly isPrivate?: boolean;
}

export interface WikiOwner {
	readonly did: Did;
	readonly handle: string | null;
}

export type NewWikiOutcome =
	| { readonly problem: Problem }
	/** `seen` is false when lichen.wiki had not taken the wiki in when the wait ended. */
	| { readonly wiki: WikiChoice; readonly seen: boolean };

/** Whether the account's PDS serves spaces: it says so by publishing a KEM key in the account's DID document. */
export async function servesPrivateWikis(
	pds: Client,
	did: Did,
): Promise<boolean> {
	const { didDoc } = await ok(
		pds.get("com.atproto.repo.describeRepo", { params: { repo: did } }),
	);
	return getAtprotoKemVerificationMaterial(didDoc as DidDocument) !== undefined;
}

/**
 * Writes a public wiki with its owner's grant, or a private one in a space of its own, as lichen.wiki
 * does, then waits until lichen.wiki lets the owner write to it.
 */
export async function createWiki(
	appview: Client,
	pds: Client,
	owner: WikiOwner,
	fields: NewWikiFields,
	wait: WaitOptions,
): Promise<NewWikiOutcome> {
	const checked = checkNewWiki(fields);
	if ("problem" in checked) return { problem: checked.problem };
	const { slug } = checked;
	if (await isWikiSlugTaken(appview, pds, owner.did, slug)) {
		return { problem: { code: "wikiSlugExists", slug } };
	}

	const record: WikiRecordFields = {
		name: fields.name,
		visibility: fields.isPrivate ? "private" : "public",
		language: fields.language,
		description: wikiDescription(fields.description ?? ""),
		createdAt: new Date().toISOString(),
	};
	const space = fields.isPrivate ? ownWikiSpace(owner.did, slug) : undefined;
	if (space && !(await createWikiSpace(pds, space))) {
		return { problem: { code: "wikiSlugExists", slug } };
	}
	const { wiki, grant } = newWikiWrites(owner.did, slug, record, space);
	await applyCreates(pds, grant ? [wiki, grant] : [wiki]);

	const viewer = await waitForWiki(appview, wiki.uri, owner.did, wait);
	return {
		wiki: {
			uri: wiki.uri,
			ownerDid: owner.did,
			ownerHandle: owner.handle,
			slug,
			name: fields.name,
			noteCount: 0,
			updatedAt: null,
			role: viewer?.role ?? null,
		},
		seen: viewer !== null,
	};
}

// The owner's repo holds no private wiki, and lichen.wiki may still hold one whose record went.
async function isWikiSlugTaken(
	appview: Client,
	pds: Client,
	did: Did,
	slug: string,
): Promise<boolean> {
	const target = { repo: did, collection: COLLECTIONS.wiki, rkey: slug };
	const [record, view] = await Promise.all([
		getRecordValue(pds, target, WikiLichenWiki.mainSchema),
		getWiki(appview, { did, slug }),
	]);
	return record !== null || view !== null;
}

/** What lichen.wiki says of the owner once they can write to the wiki, or null when the wait ended first. */
function waitForWiki(
	appview: Client,
	uri: ResourceUri,
	owner: Did,
	wait: WaitOptions,
): Promise<{ role?: string | undefined } | null> {
	return pollUntil(wait, async () => {
		const viewer = (await getWiki(appview, uri, owner))?.viewer;
		return viewer?.canWrite ? viewer : null;
	});
}
