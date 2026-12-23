import { plural } from "@lichen-wiki/sync/plural";
import {
	bookmarkedWikis,
	findWikis,
	SEARCH_LIMIT,
	type WikiChoice,
	wikisOf,
	yourWikis,
} from "@lichen-wiki/sync/wiki-search";
import { requireAccount, savedAccount } from "../account.ts";
import type { Command, Context } from "../command.ts";
import { CliError } from "../errors.ts";
import { plainText } from "../output.ts";
import { ownerDid } from "../owner.ts";
import { paint } from "../theme.ts";
import { timeAgo } from "../time-ago.ts";
import { wikiLink, wikiRef } from "../wiki-label.ts";

// Cut first when a row is wider than the terminal, as the address is what sync takes.
const NAME_COLUMN = 1;

export const list: Command = {
	args: "[@owner]",
	maxArgs: Number.POSITIVE_INFINITY,
	summary: "List wikis: yours, an owner's, or any",
	details:
		"List your wikis, or an owner's. Copy the @owner/wiki of one to sync it.",
	options: {
		all: {
			type: "boolean",
			value: "[words]",
			about: "Every wiki you can read, newest first, or those matching words",
		},
		bookmarks: { type: "boolean", about: "The wikis you bookmarked" },
	},
	examples: [
		["list", "Your wikis"],
		["list @alice.bsky.social", "Alice's wikis"],
		["list --all moss", "Wikis about moss"],
	],
	async run(context, { values, positionals }) {
		const { out } = context;
		const all = values["all"] === true;
		const bookmarks = values["bookmarks"] === true;
		if (bookmarks && (all || positionals.length > 0)) {
			throw new CliError(
				"usage",
				"--bookmarks lists your own bookmarks, it takes no owner, words or --all",
			);
		}
		if (!all && positionals.length > 1) {
			throw new CliError(
				"usage",
				`Name one owner, or search with: ${context.self} list --all ${positionals.join(" ")}`,
			);
		}
		out.progress("Finding wikis");
		const wikis = all
			? await findWikis(
					context.appview,
					positionals.join(" "),
					await signedInWikis(context),
				)
			: bookmarks
				? await yourBookmarks(context)
				: positionals[0] === undefined
					? await yourWikis(
							context.appview,
							(
								await requireAccount(
									context,
									`, or list public wikis: ${context.self} list --all`,
								)
							).did,
						)
					: await wikisOf(
							context.appview,
							await ownerDid(positionals[0]),
							await signedInWikis(context),
						);

		const dim = (text: string) => paint("punct", text);
		out.rows(
			wikis.map((wiki) => [
				{ text: wikiRef(wiki), show: (ref) => out.link(ref, wikiLink(wiki)) },
				{ text: plainText(wiki.name), show: (name) => paint("heading", name) },
				{
					text: `${wiki.noteCount} ${plural("note", wiki.noteCount)}`,
					show: dim,
				},
				{
					text: wiki.updatedAt ? `edited ${timeAgo(wiki.updatedAt)}` : "",
					show: dim,
				},
				{ text: wiki.role ?? "", show: dim },
			]),
			NAME_COLUMN,
		);
		if (wikis.length === 0) {
			const yours = !all && !bookmarks && positionals.length === 0;
			out.note(
				yours
					? `You have no wikis yet, create one: ${context.self} new`
					: "No wikis found",
			);
		}
		if (all && wikis.length === SEARCH_LIMIT) {
			out.hint(`The first ${SEARCH_LIMIT}, add words to narrow them`);
		}
		out.data({ wikis });
		return 0;
	},
};

// They give the role shown beside each wiki listed.
async function signedInWikis({ appview, env }: Context): Promise<WikiChoice[]> {
	const account = await savedAccount(env);
	return account ? yourWikis(appview, account.did) : [];
}

async function yourBookmarks(context: Context): Promise<WikiChoice[]> {
	const account = await requireAccount(context);
	return bookmarkedWikis(
		context.appview,
		await context.pds(account),
		account.did,
	);
}
