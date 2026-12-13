#!/usr/bin/env node
import { invocation } from "./invocation.ts";
import { run } from "./run.ts";

// A reader that stops early, as `| head` does, closes the pipe: that ends the command quietly.
process.stdout.on("error", (err: NodeJS.ErrnoException) => {
	if (err.code !== "EPIPE") throw err;
	process.exit();
});

process.on("SIGINT", () => {
	// Off the line progress was drawn on, so the shell's prompt starts its own.
	if (process.stderr.isTTY) process.stderr.write("\n");
	process.exit(130);
});

const code = await run(process.argv.slice(2), {
	stdout: process.stdout,
	stderr: process.stderr,
	stdoutIsTerminal: process.stdout.isTTY === true,
	stderrIsTerminal: process.stderr.isTTY === true,
	columns: process.stderr.columns ?? 80,
	env: process.env,
	cwd: process.cwd(),
	self: invocation(process.argv[1] ?? ""),
});

// Not left to the event loop, which a dependency's cache timer keeps busy. A pipe may still hold output, so it drains first.
process.stdout.write("", () =>
	process.stderr.write("", () => process.exit(code)),
);
