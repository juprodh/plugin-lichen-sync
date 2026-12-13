import type {} from "@atcute/atproto";
import { Client, ok, simpleFetchHandler } from "@atcute/client";
import { type Did, isDid, isHandle } from "@atcute/lexicons/syntax";

// Resolves handles with CORS headers, which a handle's own /.well-known/atproto-did often lacks, and serves profiles.
export const BSKY_APPVIEW = "https://public.api.bsky.app";

/** A handle or DID as typed: without the "@" or surrounding whitespace. */
export function bareActor(typed: string): string {
	return typed.trim().replace(/^@/, "");
}

export async function resolveOwner(owner: string): Promise<Did> {
	const actor = bareActor(owner);
	if (isDid(actor)) return actor;
	if (!isHandle(actor))
		throw new Error(
			`"${owner}" is not a handle, it should look like alice.bsky.social`,
		);
	const resolver = new Client({
		handler: simpleFetchHandler({ service: BSKY_APPVIEW }),
	});
	const { did } = await ok(
		resolver.get("com.atproto.identity.resolveHandle", {
			params: { handle: actor },
		}),
	);
	if (!isDid(did)) throw new Error(`${actor} resolved to an invalid DID`);
	return did;
}
