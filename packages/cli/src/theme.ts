import { styleText } from "node:util";

type Style = Parameters<typeof styleText>[0];

// The terminal's 16 colors only, so the output follows its theme, light or dark.
const THEME = {
	heading: "bold",
	punct: "dim",
	section: ["bold", "yellow"],
	literal: ["bold", "green"],
	placeholder: "green",
	ok: "green",
	from: "cyan",
	to: "green",
	edited: "yellow",
	removed: "red",
	error: "red",
	warning: "yellow",
	hint: "cyan",
	ask: "cyan",
	busy: "cyan",
} satisfies Record<string, Style>;

export type Role = keyof typeof THEME;

/** Painted always: a stream without color strips it as it writes. */
export function paint(role: Role, text: string): string {
	return styleText(THEME[role], text, { validateStream: false });
}

/** A message led by its kind, as `Warning: …`. */
export function notice(
	kind: "error" | "warning" | "hint",
	text: string,
): string {
	const word = `${kind[0]?.toUpperCase()}${kind.slice(1)}:`;
	return `${paint(kind, word)} ${text}`;
}
