import type { App } from "obsidian";

export function session(app: App): string | null {
	// biome-ignore lint/plugin/secrets-in-secrets: the session outside secrets.ts
	return app.secretStorage.getSecret("session");
}
