import type { App } from "obsidian";

export function session(app: App): string | null {
	return app.secretStorage.getSecret("session");
}
