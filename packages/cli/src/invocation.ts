const PACKAGE = "@lichen-wiki/cli";

// Where each runner unpacks a package it runs without installing it.
const RUNNERS: readonly (readonly [RegExp, string])[] = [
	[/[\\/]_npx[\\/]/, "npx"],
	[/[\\/]\.?bunx-/, "bunx"],
	[/[\\/]pnpm[\\/]dlx[\\/]/, "pnpm dlx"],
];

/** What to type to run lichen again, from the path of the script running: `lichen` only once it is installed. */
export function invocation(script: string): string {
	const runner = RUNNERS.find(([path]) => path.test(script))?.[1];
	return runner ? `${runner} ${PACKAGE}` : "lichen";
}
