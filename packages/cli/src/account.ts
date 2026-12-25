import type {} from "@atcute/atproto";
import { Client, ok } from "@atcute/client";
import type { Did } from "@atcute/lexicons/syntax";
import { signedInDid } from "@lichen-wiki/sync/oauth";
import {
	signedInTokenSession,
	type TokenSession,
} from "@lichen-wiki/sync/read-tokens";
import type { Context } from "./command.ts";
import { CliError, toCliError } from "./errors.ts";
import { cliOAuth } from "./loopback-oauth.ts";
import {
	configDir,
	readSessionFile,
	type SessionFile,
} from "./session-file.ts";

type Env = Readonly<Record<string, string | undefined>>;

export interface Account {
	readonly did: Did;
	readonly dir: string;
	readonly file: SessionFile;
}

/** Null when signed out. */
export async function savedAccount(env: Env): Promise<Account | null> {
	const dir = configDir(env);
	const file = await readSessionFile(dir);
	const did = file && signedInDid(file.sessions);
	return file && did ? { did, dir, file } : null;
}

/** `instead` ends the refusal with what works logged out. */
export async function requireAccount(
	{ env, self }: Pick<Context, "env" | "self">,
	instead = "",
): Promise<Account> {
	const account = await savedAccount(env);
	if (!account) {
		throw new CliError(
			"not-logged-in",
			`Not logged in, run: ${self} login${instead}`,
		);
	}
	return account;
}

/** The account's PDS, refreshing the session when it is due. */
export async function accountPds(
	account: Account,
	self: string,
): Promise<Client> {
	try {
		const session = await cliOAuth(account.dir, account.file).restore(
			account.did,
		);
		return new Client({ handler: session });
	} catch (err) {
		const error = toCliError(err);
		if (error.code === "unreachable") throw error;
		throw new CliError(
			"session-ended",
			`Session expired, log in again: ${self} login`,
		);
	}
}

/** The saved account, as the reads' tokens ask for it; null when signed out. */
export async function accountTokenSession(
	env: Env,
): Promise<TokenSession | null> {
	const account = await savedAccount(env);
	return (
		account &&
		signedInTokenSession(
			account.file.sessions,
			cliOAuth(account.dir, account.file),
		)
	);
}

/** Null when the PDS cannot say: the handle is for display, and the DID addresses a wiki as well. */
export async function accountHandle(
	pds: Client,
	did: Did,
): Promise<string | null> {
	try {
		const repo = await ok(
			pds.get("com.atproto.repo.describeRepo", { params: { repo: did } }),
		);
		return repo.handleIsCorrect ? repo.handle : null;
	} catch {
		return null;
	}
}
