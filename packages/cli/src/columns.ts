const GAP = "  ";
const NARROWEST = 8;
// East Asian wide characters, which take two cells in a terminal.
const WIDE = /[ᄀ-ᅟ⺀-꓏가-힣豈-﫿︰-﹏＀-｠￠-￦]/u;

/** A cell's text, and how to show it once cut to fit. */
export interface Cell {
	readonly text: string;
	readonly show?: (text: string) => string;
}

interface Layout {
	readonly indent?: string;
	/** The terminal's width, or null to never cut. */
	readonly width?: number | null;
	/** The column that gives way when a row is wider than the terminal. */
	readonly shrink?: number | undefined;
}

/** Rows as columns two spaces apart, with no trailing space. */
export function columns(
	rows: readonly (readonly Cell[])[],
	{ indent = "", width = null, shrink }: Layout = {},
): string[] {
	const widths: number[] = [];
	for (const row of rows) {
		row.forEach(({ text }, i) => {
			widths[i] = Math.max(widths[i] ?? 0, cells(text));
		});
	}
	const total =
		indent.length +
		widths.reduce((sum, w) => sum + w, 0) +
		GAP.length * (widths.length - 1);
	if (width !== null && shrink !== undefined && total > width) {
		const current = widths[shrink] ?? 0;
		widths[shrink] = Math.max(
			Math.min(NARROWEST, current),
			current - (total - width),
		);
	}
	return rows.map((row) => {
		const shown = row.slice(0, lastFilled(row) + 1);
		return (
			indent +
			shown
				.map(({ text, show }, i) => {
					const fit = cut(text, widths[i] ?? 0);
					const padding =
						i === shown.length - 1
							? ""
							: " ".repeat((widths[i] ?? 0) - cells(fit));
					return (show ? show(fit) : fit) + padding;
				})
				.join(GAP)
		);
	});
}

function lastFilled(row: readonly Cell[]): number {
	return row.findLastIndex(({ text }) => text !== "");
}

/** The terminal cells `text` takes. */
function cells(text: string): number {
	let count = 0;
	for (const char of text) count += WIDE.test(char) ? 2 : 1;
	return count;
}

function cut(text: string, width: number): string {
	if (cells(text) <= width) return text;
	let fit = "";
	for (const char of text) {
		if (cells(fit + char) > width - 1) break;
		fit += char;
	}
	return `${fit}…`;
}
