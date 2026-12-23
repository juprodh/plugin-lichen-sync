import { type Cell, columns } from "./columns.ts";
import type { Command, Options } from "./command.ts";
import { paint } from "./theme.ts";

const TAGLINE = "Sync and explore Lichen wikis from your terminal";

export function overview(commands: Readonly<Record<string, Command>>): string {
	const rows = Object.entries(commands)
		.sort(([a], [b]) => a.localeCompare(b))
		.map(([name, { args, summary }]) => [typed(name, args), { text: summary }]);
	return [
		`${TAGLINE}.`,
		"",
		usage("lichen", "<command> [options]"),
		"",
		paint("section", "Commands:"),
		...table(rows),
		"",
		paint(
			"punct",
			"lichen <command> --help for options and examples, lichen --version for the version",
		),
	].join("\n");
}

export function commandHelp(
	name: string,
	{ args, details, options, examples }: Command,
	shared: Options,
): string {
	const flags = Object.entries({ ...options, ...shared }).map(
		([flag, { short, value, about }]) => [
			typed(`${short ? `-${short}, ` : "    "}--${flag}`, value ?? ""),
			{ text: about },
		],
	);
	return [
		usage(`lichen ${name}`, args),
		"",
		details,
		"",
		paint("section", "Options:"),
		...table(flags),
		"",
		paint("section", "Examples:"),
		...table(
			examples.map(([args, what]) => [
				typed(`lichen ${args}`, ""),
				{ text: what },
			]),
		),
	].join("\n");
}

/** The closest of `known` to a mistyped word, or null when none is near. */
export function closest(
	typed: string,
	known: readonly string[],
): string | null {
	const near = known
		.map((word) => ({ word, distance: editDistance(typed, word) }))
		.filter(({ word, distance }) => distance <= 2 && distance < word.length - 1)
		.sort((a, b) => a.distance - b.distance);
	return near[0]?.word ?? null;
}

function table(rows: readonly (readonly Cell[])[]): string[] {
	return columns(rows, { indent: "  " });
}

// Clap's colors, which cargo and many other CLIs share.
function usage(literal: string, args: string): string {
	return `${paint("section", "Usage:")} ${typed(literal, args).show()}`;
}

/** What to type, then what to put in its place; help is never cut, so it shows whole. */
function typed(literal: string, args: string): Cell & { show: () => string } {
	const shown = args ? ` ${paint("placeholder", args)}` : "";
	return {
		text: args ? `${literal} ${args}` : literal,
		show: () => `${paint("literal", literal)}${shown}`,
	};
}

/** Levenshtein's. */
function editDistance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (let i = 0; i < a.length; i++) {
		const letter = a[i];
		const next = [i + 1];
		for (let j = 0; j < b.length; j++) {
			next.push(
				Math.min(
					(next[j] as number) + 1,
					(row[j + 1] as number) + 1,
					(row[j] as number) + (letter === b[j] ? 0 : 1),
				),
			);
		}
		row = next;
	}
	return row[b.length] as number;
}
