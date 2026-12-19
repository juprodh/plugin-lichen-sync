import {
	Client,
	ClientResponseError,
	type FetchHandler,
	ok,
	simpleFetchHandler,
} from "@atcute/client";
import type { Did, Nsid, ResourceUri } from "@atcute/lexicons/syntax";
import {
	WikiLichenGetBlob,
	WikiLichenGetNote,
	WikiLichenGetWiki,
	WikiLichenListNotes,
	WikiLichenListWikis,
	WikiLichenSearchWikis,
} from "@lichen-wiki/client/lexicons/index";

/** lichen.wiki: the appview the plugin reads, and the host of its OAuth client. */
export const LICHEN_ORIGIN = "https://lichen.wiki";
const PAGE_SIZE = 100;

// lichen.wiki counts reads by the minute, so a reply that does not say how long waits one out.
const DEFAULT_WAIT_SECONDS = 60;
const LONGEST_WAIT_SECONDS = 120;
const RETRIES = 3;

/** The service-auth token a read of `lxm` carries, or null to read as no one. */
export type ReadToken = (lxm: Nsid) => Promise<string | null>;

interface RateLimitOptions {
	/** The host's timer: the sync also runs where there is no window. */
	readonly sleep: (ms: number) => Promise<void>;
	readonly onWait?: (seconds: number) => void;
}

export interface AppviewOptions extends RateLimitOptions {
	/** Serves the private wikis its account may read. */
	readonly token: ReadToken;
}

export function lichenAppview(options: AppviewOptions): Client {
	return new Client({
		handler: readHandler(
			simpleFetchHandler({ service: LICHEN_ORIGIN }),
			options,
		),
	});
}

/** The wait goes around the token, so a read sent again asks for one anew: a wait can outlive it. @internal */
export function readHandler(
	fetch: FetchHandler,
	options: AppviewOptions,
): FetchHandler {
	return waitOutRateLimits(withReadTokens(fetch, options.token), options);
}

/** `fetch`, its XRPC calls carrying the token `token` gives for their method. @internal */
export function withReadTokens(
	fetch: FetchHandler,
	token: ReadToken,
): FetchHandler {
	return async (pathname, init) => {
		const lxm = pathname.replace(/^\/xrpc\//, "").split("?")[0] as Nsid;
		const bearer = await token(lxm);
		if (!bearer) return fetch(pathname, init);
		const headers = new Headers(init.headers);
		headers.set("authorization", `Bearer ${bearer}`);
		return fetch(pathname, { ...init, headers });
	};
}

/** A first sync reads each note in its own request, more than a minute allows from about 115 notes. @internal */
export function waitOutRateLimits(
	fetch: FetchHandler,
	{ sleep, onWait }: RateLimitOptions,
): FetchHandler {
	return async (pathname, init) => {
		for (let retries = 0; ; retries++) {
			const response = await fetch(pathname, init);
			if (response.status !== 429 || retries === RETRIES) return response;
			const seconds =
				Number(response.headers.get("retry-after")) || DEFAULT_WAIT_SECONDS;
			if (seconds > LONGEST_WAIT_SECONDS) return response;
			onWait?.(seconds);
			await sleep(seconds * 1000);
		}
	};
}

// Ingest's own check, so false means ingest would drop the viewer's revisions.
export async function canWrite(
	appview: Client,
	wiki: ResourceUri,
	viewer: Did,
): Promise<boolean> {
	const view = await ok(
		appview.call(WikiLichenGetWiki, { params: { uri: wiki, viewer } }),
	);
	return view.viewer?.canWrite === true;
}

/**
 * Null when Lichen has no such wiki, or none its reader may read.
 * By owner and slug when typed: a wiki in a space has no at:// address to build from them.
 */
export async function getWiki(
	appview: Client,
	wiki: ResourceUri | { did: Did; slug: string },
	viewer?: Did,
) {
	try {
		return await ok(
			appview.call(WikiLichenGetWiki, {
				params: {
					...(typeof wiki === "string" ? { uri: wiki } : wiki),
					...(viewer ? { viewer } : {}),
				},
			}),
		);
	} catch (err) {
		if (err instanceof ClientResponseError && err.error === "NotFound") {
			return null;
		}
		throw err;
	}
}

/** Every wiki the DID holds a role on, its own and others'. */
export async function listWikis(appview: Client, did: Did) {
	const { wikis } = await ok(
		appview.call(WikiLichenListWikis, { params: { did } }),
	);
	return wikis;
}

/** Wikis by name, slug, owner handle and description, public ones and those its reader may read; the most recently updated when `q` is empty. */
export async function searchWikis(appview: Client, q: string, limit: number) {
	const { wikis } = await ok(
		appview.call(WikiLichenSearchWikis, { params: { q, limit } }),
	);
	return wikis;
}

/** Deleted notes too, marked by their `status`, so a pull can remove their files. */
export async function* listNotes(appview: Client, wiki: ResourceUri) {
	let cursor: string | undefined;
	do {
		const page = await ok(
			appview.call(WikiLichenListNotes, {
				params: {
					wiki,
					limit: PAGE_SIZE,
					includeDeleted: true,
					...(cursor ? { cursor } : {}),
				},
			}),
		);
		yield* page.notes;
		cursor = page.cursor;
	} while (cursor);
}

// A deleted note keeps its slug, since slugs are permanent.
export async function isSlugTaken(
	appview: Client,
	wiki: ResourceUri,
	slug: string,
): Promise<boolean> {
	try {
		await ok(appview.call(WikiLichenGetNote, { params: { wiki, slug } }));
		return true;
	} catch (err) {
		if (err instanceof ClientResponseError && err.error === "NoteDeleted") {
			return true;
		}
		if (err instanceof ClientResponseError && err.error === "NotFound") {
			return false;
		}
		throw err;
	}
}

/** Null when the note is deleted or missing. */
export async function getNote(appview: Client, uri: ResourceUri) {
	try {
		return await ok(appview.call(WikiLichenGetNote, { params: { uri } }));
	} catch (err) {
		if (
			err instanceof ClientResponseError &&
			(err.error === "NoteDeleted" || err.error === "NotFound")
		) {
			return null;
		}
		throw err;
	}
}

/** The bytes of an image the wiki's notes show. */
export function getImage(
	appview: Client,
	wiki: ResourceUri,
	{ did, cid }: { did: string; cid: string },
): Promise<Uint8Array> {
	return ok(
		appview.call(WikiLichenGetBlob, {
			params: { wiki, did: did as Did, cid: cid },
			as: "bytes",
		}),
	);
}
