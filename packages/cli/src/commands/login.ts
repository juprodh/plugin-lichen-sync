import { isActorIdentifier, isDid } from "@atcute/lexicons/syntax";
import { OAuthCallbackError } from "@atcute/oauth-node-client";
import { bareActor } from "@lichen-wiki/sync/identity";
import { askUntil } from "../ask-until.ts";
import type { Command } from "../command.ts";
import { CliError } from "../errors.ts";
import { openBrowser, pastedAnswer, signIn } from "../loopback-oauth.ts";
import { notAHandle, ownerDid } from "../owner.ts";
import { configDir } from "../session-file.ts";
import { paint } from "../theme.ts";

export const login: Command = {
	args: "[handle]",
	maxArgs: 1,
	summary: "Log in with your browser",
	details: `Log in with your atmosphere account, such as Bluesky, in your browser. You need
it to sync your edits and your private wikis, not to read public ones. A login
lasts up to two weeks.

When your browser is on another machine, as over SSH, it ends on a page it
cannot open: paste that page's address in the terminal.`,
	options: {},
	examples: [["login alice.bsky.social", "Log in as alice"]],
	async run({ out, ask, env, self }, { positionals }) {
		const [typed] = positionals;
		if (typed === undefined && !ask) {
			throw new CliError(
				"usage",
				`Name your account: ${self} login alice.bsky.social`,
			);
		}
		const findAccount = async (answer: string) => {
			const actor = bareActor(answer);
			if (!isActorIdentifier(actor)) throw notAHandle(answer);
			out.progress("Finding your account");
			await ownerDid(actor);
			return actor;
		};
		const actor =
			typed === undefined && ask
				? await askUntil(
						ask,
						out,
						"Your handle, such as alice.bsky.social",
						findAccount,
					)
				: await findAccount(typed ?? "");
		const show = (url: URL) => {
			out.note(`Opening your browser to log in, or visit:\n${url.href}`);
			out.progress("Waiting for your browser");
			openBrowser(url);
		};
		const askPasted =
			ask &&
			((redirectUri: string, signal: AbortSignal) =>
				askUntil(
					(question, fallback) => ask(question, fallback, signal),
					out,
					"Waiting for your browser. If it ends on a page it can't open, paste that page's address here",
					(typed) => pastedAnswer(typed, redirectUri),
				));
		const did = await signIn(configDir(env), actor, show, askPasted).catch(
			(err: unknown) => {
				if (
					err instanceof OAuthCallbackError &&
					err.error === "access_denied"
				) {
					throw new CliError("failed", "Login cancelled");
				}
				throw err;
			},
		);
		const handle = isDid(actor) ? null : actor;
		out.line(
			`${paint("ok", "✓")} Logged in as ${paint("heading", handle ?? did)}`,
		);
		out.hint(`See your wikis: ${self} list`);
		out.data({ did, handle });
		return 0;
	},
};
