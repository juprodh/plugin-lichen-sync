import type { Ask } from "./ask.ts";
import { CliError, type ErrorCode } from "./errors.ts";
import { type Output, paint } from "./output.ts";

const TRIES = 3;
const MISTYPED: readonly ErrorCode[] = [
	"usage",
	"account-not-found",
	"wiki-not-found",
];

/** Asks again while `read` refuses what was typed, up to a limit, so a script answering the same each time ends. */
export async function askUntil<T>(
	ask: Ask,
	out: Output,
	question: string,
	read: (answer: string) => T | Promise<T>,
	fallback?: string,
): Promise<T> {
	for (let tries = 1; ; tries++) {
		const answer = await ask(question, fallback);
		try {
			return await read(answer);
		} catch (err) {
			const mistyped = err instanceof CliError && MISTYPED.includes(err.code);
			if (!mistyped || tries === TRIES) throw err;
			out.note(`${paint("yellow", "!")} ${err.message}`);
		}
	}
}
