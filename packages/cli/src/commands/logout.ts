import { signedInDid } from "@lichen-wiki/sync/oauth";
import type { Command } from "../command.ts";
import { cliOAuth } from "../loopback-oauth.ts";
import {
	configDir,
	readSessionFile,
	removeSessionFile,
} from "../session-file.ts";
import { paint } from "../theme.ts";

export const logout: Command = {
	args: "",
	maxArgs: 0,
	summary: "Log out",
	details: "Log out, ending the session here and on your account's server.",
	options: {},
	examples: [["logout", "Log out"]],
	async run({ out, env }) {
		const dir = configDir(env);
		const file = await readSessionFile(dir);
		const did = file && signedInDid(file.sessions);
		let revoked = true;
		if (file && did) {
			try {
				await cliOAuth(dir, file).revoke(did);
			} catch {
				revoked = false;
			}
		}
		await removeSessionFile(dir);
		out.line(did ? `${paint("ok", "✓")} Logged out` : "Not logged in");
		if (!revoked) {
			out.warn(
				"Your account's server didn't answer, the session will expire there on its own",
			);
		}
		out.data({ loggedOut: did ?? null });
		return 0;
	},
};
