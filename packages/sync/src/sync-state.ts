import { isWithin } from "./folders.ts";
import { siteImages } from "./images.ts";
import { asRecord, stringField } from "./json.ts";

/** What the last sync left for one note, to tell a remote change from a local one. */
export interface SyncedNote {
	readonly path: string;
	/** The note's head when last synced. */
	readonly head: string;
	/** The note's text at that head: a file that differs was edited here, and a merge starts from it. */
	readonly base: string;
	/** The image files uploaded under another id than their own, their metadata out: each file's id and its address in `base`. */
	readonly uploads?: Readonly<Record<string, string>>;
}

/** Keyed by note at-uri. */
export type WikiState = Readonly<Record<string, SyncedNote>>;

/** Keyed by wiki at-uri. */
export type SyncState = Readonly<Record<string, WikiState>>;

/** The state with the note synced at `from` moved to `to`, when `to` is still one of the wiki's notes. */
export function renameSyncedPath(
	state: WikiState,
	from: string,
	to: string,
	isNote: (path: string) => boolean,
): WikiState {
	// A file moved out of the wiki is no longer a note, so it reads as missing.
	if (!isNote(to)) return state;
	const entry = Object.entries(state).find(([, note]) => note.path === from);
	if (!entry) return state;
	const [uri, note] = entry;
	return { ...state, [uri]: { ...note, path: to } };
}

/** The state with every note synced at or under `from` moved to `to`, those still the wiki's notes. */
export function moveSyncedFolder(
	state: WikiState,
	from: string,
	to: string,
	isNote: (path: string) => boolean,
): WikiState {
	let changed = false;
	const moved: Record<string, SyncedNote> = {};
	for (const [uri, note] of Object.entries(state)) {
		const path = to + note.path.slice(from.length);
		const follows = isWithin(note.path, from) && isNote(path);
		changed ||= follows;
		moved[uri] = follows ? { ...note, path } : note;
	}
	return changed ? moved : state;
}

// An entry missing a field cannot be trusted to guard a local edit, so it is dropped.
export function parseSyncState(data: unknown): SyncState {
	const wikis: Record<string, WikiState> = {};
	for (const [wiki, notes] of Object.entries(asRecord(data))) {
		const parsed: Record<string, SyncedNote> = {};
		for (const [note, entry] of Object.entries(asRecord(notes))) {
			const raw = asRecord(entry);
			const path = stringField(raw, "path");
			const head = stringField(raw, "head");
			if (path && head && typeof raw["base"] === "string") {
				const uploads = Object.entries(asRecord(raw["uploads"])).filter(
					(entry): entry is [string, string] => typeof entry[1] === "string",
				);
				parsed[note] = {
					path,
					head,
					base: siteImages(raw["base"]),
					...(uploads.length > 0
						? { uploads: Object.fromEntries(uploads) }
						: {}),
				};
			}
		}
		wikis[wiki] = parsed;
	}
	return wikis;
}
