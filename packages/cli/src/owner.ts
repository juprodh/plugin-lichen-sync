import { ClientResponseError } from "@atcute/client";
import { type Did, isActorIdentifier } from "@atcute/lexicons/syntax";
import { bareActor, resolveOwner } from "@lichen-wiki/sync/identity";
import { CliError } from "./errors.ts";

export function notAHandle(typed: string): CliError {
	const actor = bareActor(typed);
	const help = /^[a-z0-9-]+$/i.test(actor)
		? `is not a handle, did you mean ${actor}.bsky.social?`
		: actor.includes("@")
			? "is an email, use a handle such as alice.bsky.social"
			: "is not a handle, it should look like alice.bsky.social";
	return new CliError("usage", `"${typed}" ${help}`);
}

/** The DID of an account typed as a handle or a DID. */
export async function ownerDid(typed: string): Promise<Did> {
	const actor = bareActor(typed);
	if (!isActorIdentifier(actor)) {
		throw notAHandle(typed);
	}
	try {
		return await resolveOwner(actor);
	} catch (err) {
		if (err instanceof ClientResponseError && err.status === 400) {
			throw new CliError("account-not-found", `No account found for ${actor}`);
		}
		throw err;
	}
}
