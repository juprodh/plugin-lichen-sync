/** The folder as a title. */
export function folderLabel(folder: string): string {
	return folder || "Whole vault";
}

/** The folder within a sentence. */
export function folderName(folder: string): string {
	return folder || "the whole vault";
}
