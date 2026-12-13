import { expect, test } from "bun:test";
import {
	mkdir,
	mkdtemp,
	readFile,
	rename,
	rm,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fakeAppview, fakeNote, OWNER } from "../../sync/tests/fakes.ts";
import { lichen } from "./terminal.ts";

async function syncedFolder() {
	const appview = fakeAppview([fakeNote("a"), fakeNote("b")]).client;
	const folder = await mkdtemp(join(tmpdir(), "lichen-folder-"));
	const run = (args: string[], cwd = folder) =>
		lichen(args, { cwd, appview, env: { XDG_CONFIG_HOME: "/nowhere" } });
	await run(["sync", `@${OWNER}/notes`]);
	const file = (path: string) => readFile(join(folder, path), "utf8");
	return { folder, run, file };
}

test("brings back the deleted files, after which the folder matches", async () => {
	const { folder, run, file } = await syncedFolder();
	await rm(join(folder, "a.md"));
	await rm(join(folder, "b.md"));

	const { code, stdout } = await run(["restore"]);

	expect(code).toBe(0);
	expect(stdout).toBe("✓ Restored a.md\n✓ Restored b.md\n");
	expect(await file("a.md")).toBe("a body");
	expect((await run(["sync"])).code).toBe(0);
});

test("brings back only the file named, from any subfolder", async () => {
	const { folder, run, file } = await syncedFolder();
	await mkdir(join(folder, "drafts"));
	await rm(join(folder, "a.md"));
	await rm(join(folder, "b.md"));

	await run(["restore", "a.md"], join(folder, "drafts"));
	expect(await file("a.md")).toBe("a body");
	expect(file("b.md")).rejects.toThrow();

	await run(["restore", "../b.md"], join(folder, "drafts"));
	expect(await file("b.md")).toBe("b body");
});

test("leaves a file that is still there as it is", async () => {
	const { folder, run, file } = await syncedFolder();
	await writeFile(join(folder, "a.md"), "edited");
	await rm(join(folder, "b.md"));

	const { code, stderr } = await run(["restore", "b.md", "a.md"]);

	expect(code).toBe(2);
	expect(stderr).toContain("a.md is still here");
	expect(await file("a.md")).toBe("edited");
	expect(file("b.md")).rejects.toThrow();
});

test("leaves out a file that was renamed", async () => {
	const { folder, run, file } = await syncedFolder();
	await rename(join(folder, "a.md"), join(folder, "c.md"));

	expect((await run(["restore"])).stdout).toBe("No deleted files to restore\n");
	expect(file("a.md")).rejects.toThrow();
});

test("refuses a file that was never synced, and a folder with no wiki", async () => {
	const { run } = await syncedFolder();
	expect((await run(["restore", "x.md"])).stderr).toContain(
		'No synced file named "x.md"',
	);

	const unlinked = await mkdtemp(join(tmpdir(), "lichen-folder-"));
	expect((await run(["restore"], unlinked)).code).toBe(2);
});
