import { setTimeout as sleep } from "node:timers/promises";
import {
	checkNewWiki,
	checkWikiName,
	wikiSlugFrom,
} from "@lichen-wiki/client/check";
import { isWithinFieldLimit, TEXT_FIELDS } from "@lichen-wiki/client/fields";
import { describeProblem, type Problem } from "@lichen-wiki/client/problems";
import { LICHEN_ORIGIN } from "@lichen-wiki/sync/appview";
import {
	createWiki,
	type NewWikiFields,
	servesPrivateWikis,
} from "@lichen-wiki/sync/new-wiki";
import { parseWikiRef } from "@lichen-wiki/sync/wiki-search";
import { accountHandle, requireAccount } from "../account.ts";
import type { Ask } from "../ask.ts";
import { askUntil } from "../ask-until.ts";
import type { Command } from "../command.ts";
import { CliError } from "../errors.ts";
import {
	closestLanguage,
	languageCode,
	languageName,
	systemLanguage,
} from "../language.ts";
import { type Output, paint, plainText } from "../output.ts";
import { wikiLink, wikiRef } from "../wiki-label.ts";

export const newWiki: Command = {
	args: "[name]",
	maxArgs: Number.POSITIVE_INFINITY,
	summary: "Create a wiki",
	details: `Create a wiki, empty: sync then fills it from a folder. Anyone can read it, unless
it is --private. In a terminal it asks for what you leave out.`,
	options: {
		private: {
			type: "boolean",
			about: "Only its members can read it",
		},
		address: {
			type: "string",
			value: "<address>",
			about: "Its address (default: made from the name)",
		},
		description: {
			type: "string",
			value: "<text>",
			about: "What it is about",
		},
		language: {
			type: "string",
			value: "<language>",
			about:
				"Language of its notes, by name or BCP 47 code (default: your system's)",
		},
	},
	examples: [
		["new Garden notes", "Create it, asking for the rest"],
		["new Jardin --language fr --no-input", "Create it, asking nothing"],
		["new Diary --private", "Create it for its members alone"],
	],
	async run({ out, ask, env, appview, pds, self }, { values, positionals }) {
		const account = await requireAccount({ env, self });
		const client = await pds(account);
		const handle = await accountHandle(client, account.did);
		const owner = handle ?? account.did;
		const isPrivate = values["private"] === true;
		// Asked before any question, since no answer would change it.
		if (isPrivate && !(await servesPrivateWikis(client, account.did))) {
			throw new CliError(
				"failed",
				"Your account's server doesn't support private wikis yet",
			);
		}
		const given = {
			name:
				positionals.length > 0 ? wikiName(positionals.join(" ")) : undefined,
			slug: readOption(values["address"], wikiAddress),
			description: readOption(values["description"], shortDescription),
			language: readOption(values["language"], knownLanguage),
		};
		if (ask) {
			out.note(
				isPrivate
					? "Creating a private wiki, only its members can read it"
					: "Creating a public wiki, anyone can read it (--private: only its members)",
			);
		}
		const fields = ask
			? await askMissing(ask, out, given, owner)
			: {
					name: given.name ?? "",
					slug: given.slug ?? "",
					language: given.language ?? systemLanguage(),
					description: given.description ?? "",
				};

		out.progress("Creating your wiki");
		const outcome = await createWiki(
			appview,
			client,
			{ did: account.did, handle },
			{ ...fields, isPrivate },
			{ sleep },
		);
		if ("problem" in outcome) {
			throw refused(outcome.problem);
		}

		const { wiki, seen } = outcome;
		out.line(
			`${paint("green", "✓")} Created ${paint("bold", wiki.name)}: ${out.link(wikiLink(wiki), wikiLink(wiki))}`,
		);
		out.note(
			paint("dim", `Fill it from a folder: ${self} sync ${wikiRef(wiki)}`),
		);
		if (!seen) {
			// Lichen reads a private wiki through a session of its owner's, which only its own login gives it.
			const next = isPrivate
				? `log in on ${LICHEN_ORIGIN}, then sync`
				: "if the first sync fails, run it again in a minute";
			out.note(`${paint("yellow", "!")} Lichen doesn't show it yet, ${next}`);
		}
		out.data({
			wiki,
			visibility: isPrivate ? "private" : "public",
			seen,
		});
		return 0;
	},
};

function readOption(
	value: string | boolean | undefined,
	read: (typed: string) => string,
): string | undefined {
	return typeof value === "string" ? read(value) : undefined;
}

/** What the arguments and options gave, checked. */
interface Given {
	readonly name: string | undefined;
	readonly slug: string | undefined;
	readonly description: string | undefined;
	readonly language: string | undefined;
}

async function askMissing(
	ask: Ask,
	out: Output,
	given: Given,
	owner: string,
): Promise<NewWikiFields> {
	const name = given.name ?? (await askUntil(ask, out, "Name", wikiName));
	const language =
		given.language ??
		(await askUntil(
			ask,
			out,
			"Language of its notes, by name or code, as French, fr or pt-BR",
			knownLanguage,
			languageName(systemLanguage()),
		));
	const slug =
		given.slug ??
		(await askUntil(
			ask,
			out,
			`Address, fixed once created: lichen.wiki/@${owner}/`,
			wikiAddress,
			wikiSlugFrom({ name }) || undefined,
		));
	const description =
		given.description ??
		(await askUntil(
			ask,
			out,
			"Description, one or two sentences (Enter to skip)",
			shortDescription,
		));
	return { name, slug, language, description };
}

function wikiName(typed: string): string {
	const name = typed.trim();
	const problem = checkWikiName(name);
	if (problem) throw refused(problem);
	if (plainText(name) !== name) {
		throw new CliError("usage", "The name must fit on one line");
	}
	if (parseWikiRef(name)) {
		throw new CliError(
			"usage",
			`"${name}" looks like a wiki's address, give the new wiki a name, as Garden notes`,
		);
	}
	return name;
}

function knownLanguage(typed: string): string {
	const code = languageCode(typed);
	if (code) return code;
	const near = closestLanguage(typed);
	throw new CliError(
		"usage",
		`"${typed}" is not a language, ${near ? `did you mean ${near}?` : "type its name or code, as French, fr or pt-BR"}`,
	);
}

/** Refuses what the address would lose rather than changing it, since it is fixed once the wiki exists. */
function wikiAddress(typed: string): string {
	const address = typed.trim();
	const slug = wikiSlugFrom({ name: "", slug: address });
	if (address && slug === address) {
		const checked = checkNewWiki({ name: "x", language: "en", slug });
		if ("problem" in checked) throw refused(checked.problem);
		return slug;
	}
	throw new CliError(
		"usage",
		`"${typed}" is not an address, use letters a-z, numbers and hyphens${slug ? `, as ${slug}` : ""}`,
	);
}

function shortDescription(typed: string): string {
	if (isWithinFieldLimit("wiki.description", typed.trim())) return typed;
	const { graphemes } = TEXT_FIELDS["wiki.description"];
	throw new CliError(
		"usage",
		`Description is too long (max ${graphemes} characters)`,
	);
}

function refused(problem: Problem): CliError {
	return new CliError("usage", describeProblem(problem, "en"));
}
