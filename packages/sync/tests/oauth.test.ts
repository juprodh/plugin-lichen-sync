import { describe, expect, test } from "bun:test";
import type { StoredSession, StoredState } from "@atcute/oauth-node-client";
import { syncPluginClientMetadata } from "@lichen-wiki/client/sync-plugin-oauth";
import { LICHEN_ORIGIN } from "../src/appview.ts";
import {
	callbackParams,
	grantsTokenReads,
	lichenOAuth,
	type PendingSignIns,
	readsPrivateWikis,
	type Sessions,
	signedInDid,
	signInFailure,
} from "../src/oauth.ts";
import type { Saved } from "../src/saved.ts";

const session = {
	tokenSet: { sub: "did:plc:bob" },
} as unknown as StoredSession;

function signInExpiring(expiresAt: number): StoredState {
	return { expiresAt } as unknown as StoredState;
}

function saved<T>(initial: T): Saved<T> {
	let value = initial;
	return {
		get: () => value,
		save: async (next) => {
			value = next;
		},
	};
}

function oauthWith(sessions: Sessions = {}, signIns: PendingSignIns = {}) {
	const stores = { sessions: saved(sessions), signIns: saved(signIns) };
	return { oauth: lichenOAuth(stores), ...stores };
}

test("the client is the one lichen.wiki hosts, asking for Lichen's permission set, image uploads and tokens to read private wikis", () => {
	const { client_id, redirect_uris, scope } = oauthWith().oauth.metadata;
	expect(client_id).toBe(
		"https://lichen.wiki/oauth/lichen-sync/client-metadata.json",
	);
	expect(redirect_uris).toEqual([
		"https://lichen.wiki/oauth/lichen-sync/callback",
	]);
	expect(scope).toBe(
		"atproto include:wiki.lichen.permissions blob:image/* rpc?aud=did:web:lichen.wiki%23lichen_appview&lxm=wiki.lichen.getWiki&lxm=wiki.lichen.getNote&lxm=wiki.lichen.getBlob&lxm=wiki.lichen.listNotes&lxm=wiki.lichen.listWikis&lxm=wiki.lichen.searchWikis",
	);
});

test("a saved sign-in answers its callback, once", async () => {
	const { oauth, signIns } = oauthWith(
		{},
		{ s: signInExpiring(Date.now() + 60_000) },
	);
	const denied = new URLSearchParams({ state: "s", error: "access_denied" });
	const err = await oauth.callback(denied).catch((e: unknown) => e);
	expect(signInFailure(err)).toBe("login was cancelled.");
	expect(signIns.get()).toEqual({});
});

test("an expired sign-in answers no callback", async () => {
	const { oauth } = oauthWith({}, { s: signInExpiring(Date.now() - 1) });
	const params = new URLSearchParams({ state: "s", code: "c" });
	const err = await oauth.callback(params).catch((e: unknown) => e);
	expect(signInFailure(err)).toStartWith("that login expired");
});

test("a callback's parameters leave out the obsidian:// action", () => {
	const params = callbackParams({
		action: "lichen-sync",
		code: "c",
		state: "s",
	});
	expect(Object.fromEntries(params)).toEqual({ code: "c", state: "s" });
});

test("a revoked session leaves the saved sessions", async () => {
	const { oauth, sessions } = oauthWith({ "did:plc:bob": session });
	await expect(oauth.revoke("did:plc:bob")).rejects.toThrow();
	expect(sessions.get()).toEqual({});
});

test("the signed-in account is the session's DID", () => {
	expect(signedInDid({})).toBeUndefined();
	expect(signedInDid({ "did:plc:bob": session })).toBe("did:plc:bob");
});

describe("grantsTokenReads", () => {
	const SCOPE = syncPluginClientMetadata(LICHEN_ORIGIN).scope;

	test("holds for the scope the plugin asks for", () => {
		expect(grantsTokenReads(SCOPE)).toBe(true);
	});

	test("reads a method named before the query", () => {
		const methods = [
			"getWiki",
			"getNote",
			"getBlob",
			"listNotes",
			"listWikis",
			"searchWikis",
		];
		const scope = methods
			.map(
				(m) => `rpc:wiki.lichen.${m}?aud=did:web:lichen.wiki%23lichen_appview`,
			)
			.join(" ");
		expect(grantsTokenReads(scope)).toBe(true);
	});

	test("holds for any method and any audience", () => {
		expect(grantsTokenReads("atproto rpc?lxm=*&aud=*")).toBe(true);
	});

	test("fails for the permission set alone", () => {
		expect(grantsTokenReads("atproto include:wiki.lichen.permissions")).toBe(
			false,
		);
	});

	test("fails for tokens addressed elsewhere", () => {
		expect(
			grantsTokenReads(SCOPE.replace("did:web:lichen.wiki", "did:web:other")),
		).toBe(false);
	});

	test("fails when a read is missing", () => {
		expect(
			grantsTokenReads(SCOPE.replace("&lxm=wiki.lichen.getNote", "")),
		).toBe(false);
	});
});

describe("readsPrivateWikis", () => {
	const sessionGranted = (scope: string) =>
		({ tokenSet: { sub: "did:plc:bob", scope } }) as unknown as StoredSession;

	test("holds for a session granted the plugin's scope", () => {
		const { scope } = syncPluginClientMetadata(LICHEN_ORIGIN);
		expect(readsPrivateWikis({ "did:plc:bob": sessionGranted(scope) })).toBe(
			true,
		);
	});

	test("fails for a session granted the permission set alone", () => {
		expect(
			readsPrivateWikis({
				"did:plc:bob": sessionGranted(
					"atproto include:wiki.lichen.permissions",
				),
			}),
		).toBe(false);
	});

	test("fails when signed out", () => {
		expect(readsPrivateWikis({})).toBe(false);
	});
});
