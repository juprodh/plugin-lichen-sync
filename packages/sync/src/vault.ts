/** The files the sync reads and writes, by vault-relative path. The host adapts its own. */
export interface Vault {
	/** Null when no file is at `path`. */
	read: (path: string) => Promise<string | null>;
	/** Creates the file, and its folders, when missing. */
	write: (path: string, content: string) => Promise<void>;
	/** The paths of the markdown files in `folder` ("" for the root) and its subfolders, none when it is missing. */
	list: (folder: string) => Promise<string[]>;
	/** Null when no file is at `path`. */
	readBytes: (path: string) => Promise<Uint8Array | null>;
	/** Creates the file, and its folders, when missing. */
	writeBytes: (path: string, bytes: Uint8Array) => Promise<void>;
	/** The path of the file that a link to `target` shows in the note at `from`: a path, or a bare name. */
	find: (target: string, from: string) => Promise<string | null>;
	/** Removes the file at `path`, to the host's trash where it has one. */
	remove: (path: string) => Promise<void>;
}
