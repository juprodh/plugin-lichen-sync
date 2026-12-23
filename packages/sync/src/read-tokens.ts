import type {} from "@atcute/atproto";
import { Client, ok } from "@atcute/client";
import type { Did, Nsid } from "@atcute/lexicons/syntax";
import type { OAuthClient } from "@atcute/oauth-node-client";
import { lichenServiceAudience } from "@lichen-wiki/client/service-auth";
import { LICHEN_ORIGIN, type ReadToken } from "./appview.ts";
import { grantsTokenReads, type Sessions, signedInDid } from "./oauth.ts";

/** The signed-in account, as much of its session as asking for a token takes. */
export interface TokenSession {
	readonly did: Did;
	/** The scope the session was granted. */
	readonly scope: string;
	/** The account's PDS; it throws when the session has lapsed. */
	pds: () => Promise<Client>;
}

/** The signed-in account among `sessions`, its PDS restored through `oauth` once a token is asked for. */
export function signedInTokenSession(
	sessions: Sessions,
	oauth: OAuthClient,
): TokenSession | null {
	const did = signedInDid(sessions);
	const session = did && sessions[did];
	if (!did || !session) return null;
	return {
		did,
		scope: session.tokenSet.scope,
		pds: async () => new Client({ handler: await oauth.restore(did) }),
	};
}

// Under the 5 minutes lichen.wiki accepts, leaving room for the PDS's clock to run ahead of it.
const TOKEN_LIFETIME_S = 3 * 60;
// Renewed this long before it expires, so a read already sent still verifies.
const RENEW_BEFORE_MS = 30_000;

/**
 * Tokens from the signed-in account's PDS, one per method, each serving that method's reads until shortly before it expires.
 * Null, so the read goes as no one's, when signed out, when the session lapsed, or when it was granted before the scope asked for tokens.
 */
export function readTokens(
	session: () => Promise<TokenSession | null>,
	now: () => number = Date.now,
): ReadToken {
	const tokens = new Map<
		string,
		{ token: Promise<string | null>; renewAt: number }
	>();
	// One restore per account, so reads sent together never refresh its session twice.
	const pdses = new Map<Did, Promise<Client>>();
	const pdsOf = (session: TokenSession): Promise<Client> => {
		let pds = pdses.get(session.did);
		if (!pds) {
			pds = session.pds();
			pdses.set(session.did, pds);
			pds.catch(() => pdses.delete(session.did));
		}
		return pds;
	};
	return async (lxm) => {
		const current = await session();
		if (!current || !grantsTokenReads(current.scope)) return null;
		const key = `${current.did} ${lxm}`;
		const held = tokens.get(key);
		if (held && held.renewAt > now()) return held.token;

		const issuedAt = now();
		const token = ask(pdsOf(current), lxm, issuedAt);
		tokens.set(key, {
			token,
			renewAt: issuedAt + TOKEN_LIFETIME_S * 1000 - RENEW_BEFORE_MS,
		});
		token.then(
			(got) => got ?? tokens.delete(key),
			() => tokens.delete(key),
		);
		return token;
	};
}

async function ask(
	restoring: Promise<Client>,
	lxm: Nsid,
	issuedAt: number,
): Promise<string | null> {
	let pds: Client;
	try {
		pds = await restoring;
	} catch {
		return null;
	}
	const { token } = await ok(
		pds.get("com.atproto.server.getServiceAuth", {
			params: {
				aud: lichenServiceAudience(LICHEN_ORIGIN),
				lxm,
				exp: Math.floor(issuedAt / 1000) + TOKEN_LIFETIME_S,
			},
		}),
	);
	return token;
}
