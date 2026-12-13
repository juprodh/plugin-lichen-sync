import { ClientResponseError } from "@atcute/client";

/** What went wrong, for a script to act on: part of the CLI's interface, as its README lists them. */
export type ErrorCode =
	| "usage"
	| "not-logged-in"
	| "session-ended"
	| "account-not-found"
	| "wiki-not-found"
	| "unreachable"
	| "rate-limited"
	| "failed";

export class CliError extends Error {
	constructor(
		readonly code: ErrorCode,
		message: string,
	) {
		super(message);
	}
}

export function toCliError(err: unknown): CliError {
	if (err instanceof CliError) return err;
	if (err instanceof ClientResponseError) {
		if (err.status === 429) {
			return new CliError(
				"rate-limited",
				"Too many requests, try again in a few minutes",
			);
		}
		if (err.status >= 502 && err.status <= 504) {
			return new CliError(
				"unreachable",
				`The server isn't answering (${err.status}), try again in a few minutes`,
			);
		}
	}
	const network = networkFailure(err);
	if (network) {
		return new CliError(
			"unreachable",
			`Can't reach the server (${network}), check your connection`,
		);
	}
	return new CliError(
		"failed",
		err instanceof Error ? err.message : String(err),
	);
}

/** Node's `fetch` fails as a `TypeError` whose cause says why, which the OAuth client may wrap in its own errors. */
function networkFailure(err: unknown): string | null {
	for (let at = err; at instanceof Error; at = at.cause) {
		if (at instanceof TypeError && at.message === "fetch failed") {
			const cause = at.cause as NodeJS.ErrnoException | undefined;
			return cause?.message || cause?.code || at.message;
		}
	}
	return null;
}
