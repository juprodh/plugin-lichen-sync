import { expect, test } from "bun:test";
import { join } from "node:path";

test("exits once the command is done, whatever timer is still running", async () => {
	const main = join(import.meta.dir, "../src/main.ts");
	const lichen = Bun.spawn(
		[
			process.execPath,
			"-e",
			`setTimeout(() => {}, 60_000); process.argv = ["", "lichen", "nonsense"]; await import(${JSON.stringify(main)});`,
		],
		{ stdout: "ignore", stderr: "pipe", timeout: 4000 },
	);

	expect(await lichen.exited).toBe(2);
	expect(await new Response(lichen.stderr).text()).toContain("nonsense");
});
