import type { App, TFile } from "obsidian";

export function stamp(app: App, file: TFile): Promise<void> {
	// biome-ignore lint/plugin/sync-state-in-data: sync state in a note
	return app.fileManager.processFrontMatter(
		file,
		(matter: Record<string, unknown>) => {
			matter["head"] = "at://revision";
		},
	);
}
