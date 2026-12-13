import { createInterface } from "node:readline/promises";

/** The answer, or `fallback` when it is left empty. Aborting `signal` takes the question back, and rejects. */
export type Ask = (
	question: string,
	fallback?: string,
	signal?: AbortSignal,
) => Promise<string>;

/** Claude Code sets CLAUDECODE and CI runners set CI, whatever their terminal. */
export function isUnattended(
	env: Readonly<Record<string, string | undefined>>,
): boolean {
	return Boolean(env["CLAUDECODE"] || env["CI"]);
}

/**
 * Null when no one can answer: input is not a terminal, an agent runs the command, or --no-input.
 * An agent tool that runs commands in a real terminal still gets questions, so its instructions pass --no-input.
 */
export function terminalAsk(
	env: Readonly<Record<string, string | undefined>>,
	noInput: boolean,
	styled: (question: string) => string,
): Ask | null {
	if (
		noInput ||
		isUnattended(env) ||
		!process.stdin.isTTY ||
		!process.stderr.isTTY
	) {
		return null;
	}
	return async (question, fallback, signal) => {
		const lines = createInterface({
			input: process.stdin,
			output: process.stderr,
		});
		// The terminal hands Ctrl-C to readline rather than as a signal, so it is stopped here.
		lines.on("SIGINT", () => process.exit(130));
		const shown = styled(
			fallback ? `${question} (Enter for ${fallback}): ` : `${question}: `,
		);
		try {
			const answer = (
				await (signal
					? lines.question(shown, { signal })
					: lines.question(shown))
			).trim();
			return answer || (fallback ?? "");
		} catch (err) {
			process.stderr.write("\n");
			if (signal?.aborted) throw err;
			// Ctrl-D closes the input: read as an empty answer, it would accept a default and go on to write.
			return process.exit(130);
		} finally {
			lines.close();
		}
	};
}
