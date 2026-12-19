import type { Dirent } from "node:fs";
import { mkdir, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { basename, dirname, join, posix } from "node:path";
import type { Vault } from "@lichen-wiki/sync/vault";
import { isMissing } from "./json-file.ts";

/** The files under `root`, by `/`-separated path; hidden files and folders, as `.lichen` and `.git`, are none of the wiki's. */
export function folderVault(root: string): Vault {
	let listed: Promise<string[]> | null = null;
	return {
		async read(path) {
			return (await readBytes(join(root, path)))?.toString("utf8") ?? null;
		},
		async write(path, content) {
			const file = join(root, path);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, content);
		},
		async readBytes(path) {
			return readBytes(join(root, path));
		},
		async writeBytes(path, bytes) {
			const file = join(root, path);
			await mkdir(dirname(file), { recursive: true });
			await writeFile(file, bytes);
			listed = null;
		},
		// As Obsidian resolves a link: from the note's folder, from the root, then by name, the nearest to the root first.
		async find(target, from) {
			listed ??= visibleFiles(root, "");
			const files = await listed;
			const fromNote = posix.join(posix.dirname(from), target);
			const fromRoot = posix.normalize(target.replace(/^\/+/, ""));
			return (
				[fromNote, fromRoot].find((path) => files.includes(path)) ??
				files
					.filter((path) => basename(path) === basename(target))
					.sort((a, b) => a.split("/").length - b.split("/").length)[0] ??
				null
			);
		},
		list: async (folder) =>
			(await visibleFiles(root, folder)).filter((path) => path.endsWith(".md")),
		// No trash to reach from Node: lichen.wiki keeps the deleted note's history.
		remove: (path) => rm(join(root, path), { force: true }),
	};
}

async function readBytes(file: string): Promise<Buffer | null> {
	try {
		return await readFile(file);
	} catch (err) {
		if (isMissing(err)) return null;
		throw err;
	}
}

async function visibleFiles(root: string, folder: string): Promise<string[]> {
	let entries: Dirent[];
	try {
		entries = await readdir(join(root, folder), { withFileTypes: true });
	} catch (err) {
		if (isMissing(err)) return [];
		throw err;
	}
	const paths: string[] = [];
	for (const entry of entries) {
		if (entry.name.startsWith(".")) continue;
		const path = folder ? `${folder}/${entry.name}` : entry.name;
		if (entry.isDirectory()) paths.push(...(await visibleFiles(root, path)));
		else if (entry.isFile()) paths.push(path);
	}
	return paths;
}
