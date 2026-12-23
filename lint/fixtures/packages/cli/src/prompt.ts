// biome-ignore lint/plugin/prompts-in-ask: a prompt outside ask.ts
import { createInterface } from "node:readline/promises";

export const prompt = createInterface;
export const later = () =>
	// biome-ignore lint/plugin/prompts-in-ask: a dynamic import
	import("node:readline");
