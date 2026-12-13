import type { Command, Options } from "./command.ts";
import { paint } from "./output.ts";

const TAGLINE = "Sync and explore Lichen wikis from your terminal";

export function overview(commands: Readonly<Record<string, Command>>): string {
	const rows = Object.entries(commands).map(
		([name, { args, summary }]) => [`${name} ${args}`.trim(), summary] as const,
	);
	return [
		`${TAGLINE}.`,
		"",
		...table(rows),
		"",
		paint(
			"dim",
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
		([flag, { short, value, about }]) =>
			[
				`${short ? `-${short}, ` : "    "}--${flag}${value ? ` ${value}` : ""}`,
				about,
			] as const,
	);
	return [
		paint("bold", `lichen ${name} ${args}`.trim()),
		"",
		details,
		"",
		paint("bold", "Options"),
		...table(flags),
		"",
		paint("bold", "Examples"),
		...table(
			examples.map(([typed, what]) => [`lichen ${typed}`, what] as const),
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

function table(rows: readonly (readonly [string, string])[]): string[] {
	const width = Math.max(...rows.map(([left]) => left.length));
	return rows.map(
		([left, right]) => `  ${paint("cyan", left.padEnd(width))}  ${right}`,
	);
}

/** Levenshtein's. */
function editDistance(a: string, b: string): number {
	let row = Array.from({ length: b.length + 1 }, (_, i) => i);
	for (const [i, letter] of [...a].entries()) {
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
