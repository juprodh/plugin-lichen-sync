// biome-ignore lint/style/noRestrictedImports: the plugin's API
import "obsidian";
// biome-ignore lint/style/noRestrictedImports: a runtime's builtin
import "node:path";
// biome-ignore lint/style/noRestrictedImports: host/, to core's left
import "../host/plugin.ts";
import "./settings.ts";
