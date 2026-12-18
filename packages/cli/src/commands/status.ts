import { savedAccount } from "../account.ts";
import type { Command } from "../command.ts";
import { findLinkedFolder } from "../folder-state.ts";
import { syncFolder, unlinkedFolder } from "./sync.ts";

export const status: Command = {
	args: "",
	maxArgs: 0,
	summary: "Show this folder's wiki, and what a sync would do",
	details: `Compare this folder with its wiki, changing nothing: what a sync would bring
in from Lichen, and what it would send.

Exits 0 when the folder and the wiki match, 1 when they differ, and 2 when the
comparison could not run.`,
	options: {},
	examples: [
		["status", "What a sync would do"],
		["status --json", "The same, for a script"],
	],
	async run(context) {
		const account = await savedAccount(context.env);
		context.out.progress("Finding the wiki");
		const linked = await findLinkedFolder(context.cwd);
		if (!linked) throw unlinkedFolder(context.self);
		const { root, link } = linked;
		return syncFolder(
			context,
			account,
			{ root, wiki: link.wiki, known: link.notes, isNew: false },
			{ preview: true },
		);
	},
};
