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
