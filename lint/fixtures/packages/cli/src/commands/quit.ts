export function quit(failed: boolean): void {
	// biome-ignore lint/plugin/exit-in-main: an exit with a code
	if (failed) process.exit(2);
	// biome-ignore lint/plugin/exit-in-main: an exit without one
	process.exit();
}
