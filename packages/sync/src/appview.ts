import {
	Client,
	ClientResponseError,
	type FetchHandler,
	ok,
	simpleFetchHandler,
} from "@atcute/client";
import type { Did, ResourceUri } from "@atcute/lexicons/syntax";
import {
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

export interface RateLimitOptions {
	/** The host's timer: the sync also runs where there is no window. */
	readonly sleep: (ms: number) => Promise<void>;
	readonly onWait?: (seconds: number) => void;
}

export function lichenAppview(options: RateLimitOptions): Client {
	return new Client({
		handler: waitOutRateLimits(
			simpleFetchHandler({ service: LICHEN_ORIGIN }),
			options,
		),
	});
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

/** Null when Lichen has no such public wiki. */
export async function getWiki(appview: Client, uri: ResourceUri, viewer?: Did) {
	try {
		return await ok(
			appview.call(WikiLichenGetWiki, {
				params: { uri, ...(viewer ? { viewer } : {}) },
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

/** Public wikis by name, slug, owner handle and description; the most recently updated when `q` is empty. */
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
