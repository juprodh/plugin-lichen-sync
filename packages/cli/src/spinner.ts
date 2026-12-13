import { styleText } from "node:util";
import type { Writer } from "./output.ts";

const FRAMES = [..."⠋⠙⠹⠸⠼⠴⠦⠧⠇⠏"];
const FRAME_MS = 80;
const CLEAR_LINE = "\r\u001B[2K";

/** One line redrawn in place, first after a frame's time, so a quick step shows none. */
export class Spinner {
	private label = "";
	private frame = 0;
	private drawn = false;
	private timer: NodeJS.Timeout | null = null;

	constructor(
		private readonly writer: Writer,
		private readonly columns: number,
	) {}

	show(label: string): void {
		this.label = label;
		this.timer ??= setInterval(() => this.draw(), FRAME_MS);
	}

	/** Makes room for a line of output; the next frame draws again below it. */
	clear(): void {
		if (this.drawn) this.writer.write(CLEAR_LINE);
		this.drawn = false;
	}

	stop(): void {
		if (this.timer) clearInterval(this.timer);
		this.timer = null;
		this.clear();
	}

	private draw(): void {
		const frame = FRAMES[this.frame++ % FRAMES.length] as string;
		// A line that wraps could not be cleared whole.
		const label = this.label.slice(0, Math.max(0, this.columns - 3));
		this.writer.write(
			`${CLEAR_LINE}${styleText("cyan", frame, { validateStream: false })} ${label}`,
		);
		this.drawn = true;
	}
}
