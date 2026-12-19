import { relative, resolve, sep } from "node:path";
import { NoteImages } from "@lichen-wiki/sync/images";
import { planPush } from "@lichen-wiki/sync/push";
import type { Command } from "../command.ts";
import { CliError } from "../errors.ts";
import { findLinkedFolder } from "../folder-state.ts";
import { folderVault } from "../fs-vault.ts";
import { paint } from "../theme.ts";

export const restore: Command = {
	args: "[file]",
	maxArgs: Number.POSITIVE_INFINITY,
	summary: "Bring back files you deleted locally",
	details: `Bring back files you deleted from this folder, as they were at the last sync:
those you name, or all of them. It leaves the files you still have alone.`,
	options: {},
	examples: [
		["restore", "Bring back every deleted file"],
		['restore "Moss notes.md"', "Bring back one"],
	],
	async run({ out, cwd, self }, { positionals }) {
		const linked = await findLinkedFolder(cwd);
		if (!linked) {
			throw new CliError(
				"usage",
				`This folder isn't linked to a wiki, run: ${self} sync @owner/wiki`,
			);
		}
		const { root, link } = linked;
		const vault = folderVault(root);
		const lastSynced = new Map(
			Object.values(link.notes).map(({ path, base }) => [path, base]),
		);

		const named = positionals.map((typed) => {
			const fromHere = relative(root, resolve(cwd, typed)).replaceAll(sep, "/");
			// A hint names a file from the linked folder, whichever subfolder it is pasted in.
			const path = [fromHere, typed].find((path) => lastSynced.has(path));
			if (!path) throw new CliError("usage", `No synced file named "${typed}"`);
			return path;
		});
		for (const path of named) {
			if ((await vault.read(path)) !== null) {
				throw new CliError(
					"usage",
					`${path} is still here, nothing to restore`,
				);
			}
		}
		// The plan leaves out a renamed file, which would come back as a second note.
		const paths =
			named.length > 0
				? [...new Set(named)]
				: (await planPush(vault, "", link.notes)).missing;

		// Offline: an image that is gone too links to lichen.wiki until the next sync.
		const images = new NoteImages(vault, "", link.notes, null);
		for (const path of paths) {
			await images.write(path, lastSynced.get(path) as string);
			out.line(`${paint("ok", "✓")} Restored ${path}`);
		}
		if (paths.length === 0) out.line("No deleted files to restore");
		out.data({ folder: root, restored: paths });
		return 0;
	},
};
