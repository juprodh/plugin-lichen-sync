import { isNotePath, isWithin } from "@lichen-wiki/sync/folders";
import type { Vault } from "@lichen-wiki/sync/vault";
import { type App, normalizePath } from "obsidian";

export function hostVault(app: App): Vault {
	const makeFolderOf = async (path: string) => {
		const folder = path.split("/").slice(0, -1).join("/");
		if (folder && !app.vault.getFolderByPath(folder)) {
			await app.vault.createFolder(folder);
		}
	};
	return {
		async read(path) {
			const file = app.vault.getFileByPath(normalizePath(path));
			return file ? app.vault.read(file) : null;
		},
		async write(path, content) {
			const normalized = normalizePath(path);
			const file = app.vault.getFileByPath(normalized);
			if (file) return app.vault.modify(file, content);
			await makeFolderOf(normalized);
			await app.vault.create(normalized, content);
		},
		async readBytes(path) {
			const file = app.vault.getFileByPath(normalizePath(path));
			return file ? new Uint8Array(await app.vault.readBinary(file)) : null;
		},
		async writeBytes(path, bytes) {
			const normalized = normalizePath(path);
			const data = Uint8Array.from(bytes).buffer;
			const file = app.vault.getFileByPath(normalized);
			if (file) return app.vault.modifyBinary(file, data);
			await makeFolderOf(normalized);
			await app.vault.createBinary(normalized, data);
		},
		async find(target, from) {
			const file = app.metadataCache.getFirstLinkpathDest(
				target,
				normalizePath(from),
			);
			return file?.path ?? null;
		},
		async remove(path) {
			const file = app.vault.getFileByPath(normalizePath(path));
			// The user's choice of trash: Obsidian's, the system's, or none.
			if (file) await app.fileManager.trashFile(file);
		},
		async list(folder) {
			const root = folder ? normalizePath(folder) : "";
			return app.vault
				.getMarkdownFiles()
				.map((file) => file.path)
				.filter((path) => isWithin(path, root));
		},
	};
}

/** The notes of a wiki synced into `folder`, as the vault holds them now. */
export function notePaths(app: App, folder: string): string[] {
	return app.vault
		.getMarkdownFiles()
		.map((file) => file.path)
		.filter((path) => isNotePath(folder, path));
}
