import type { Vault } from "@lichen-wiki/sync/vault";

/** `vault` as a sync would leave it: writes and removals are kept in memory, and the files stay as they are. */
export function previewVault(vault: Vault): Vault {
	/** Null for a removed file. */
	const changed = new Map<string, string | null>();
	return {
		...vault,
		async read(path) {
			const content = changed.get(path);
			return content === undefined ? vault.read(path) : content;
		},
		async write(path, content) {
			changed.set(path, content);
		},
		// A preview brings in no image, so none is written.
		async writeBytes() {},
		async remove(path) {
			changed.set(path, null);
		},
		async list(folder) {
			const paths = new Set(await vault.list(folder));
			const prefix = folder ? `${folder}/` : "";
			for (const [path, content] of changed) {
				if (content === null) paths.delete(path);
				else if (path.startsWith(prefix)) paths.add(path);
			}
			return [...paths];
		},
	};
}
