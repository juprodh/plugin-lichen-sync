import { stripVTControlCharacters } from "node:util";
import { type Cell, columns } from "./columns.ts";
import type { CliError } from "./errors.ts";
import { Spinner } from "./spinner.ts";
import { notice, paint } from "./theme.ts";

type Env = Readonly<Record<string, string | undefined>>;

export interface Writer {
	write: (text: string) => unknown;
}

export interface OutputOptions {
	readonly stdout: Writer;
	readonly stderr: Writer;
	readonly json: boolean;
	/** Each stream's own, since one may be a terminal and the other a file. */
	readonly color: { readonly stdout: boolean; readonly stderr: boolean };
	/** Progress is drawn on stderr, and links on stdout. */
	readonly effects: boolean;
	readonly columns: number;
	/** Stdout's width when it is a terminal, which rows are cut to; null leaves them whole. */
	readonly width: number | null;
}

/** Results go to stdout and everything else to stderr, so a pipe or an agent reads results alone. */
export class Output {
	private readonly spinner: Spinner | null;

	constructor(private readonly options: OutputOptions) {
		this.spinner = options.effects
			? new Spinner(options.stderr, options.columns)
			: null;
	}

	link(text: string, url: string): string {
		return this.options.effects && this.options.color.stdout
			? `\u001B]8;;${url}\u001B\\${text}\u001B]8;;\u001B\\`
			: text;
	}

	/** A result line, left out under --json, where `data` carries the result. */
	line(text = ""): void {
		if (!this.options.json) this.text(text);
	}

	/** For help and the version, which --json leaves as they are. */
	text(text: string): void {
		this.spinner?.clear();
		const { stdout, color } = this.options;
		stdout.write(`${color.stdout ? text : stripVTControlCharacters(text)}\n`);
	}

	/** Result rows lined up in columns, the `shrink` one, if any, cut to fit the terminal. */
	rows(rows: readonly (readonly Cell[])[], shrink?: number): void {
		const lines = columns(rows, { width: this.options.width, shrink });
		for (const line of lines) this.line(line);
	}

	data(value: unknown): void {
		if (!this.options.json) return;
		this.options.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
	}

	note(text: string): void {
		this.spinner?.clear();
		this.options.stderr.write(`${this.forStderr(text)}\n`);
	}

	/** On stderr for a person, and as the result under --json. */
	error({ code, message }: CliError): void {
		this.note(notice("error", message));
		this.data({ error: { code, message } });
	}

	warn(text: string): void {
		this.note(notice("warning", text));
	}

	/** What to run next, or how to go on. */
	hint(text: string): void {
		this.note(notice("hint", text));
	}

	/** What the command is busy with, until the next one or `done`. */
	progress(label: string): void {
		this.spinner?.show(label);
	}

	done(): void {
		this.spinner?.stop();
	}

	/** A question as the terminal shows it, with nothing left drawing over its answer. */
	question(text: string): string {
		this.done();
		return this.forStderr(`${paint("ask", "?")} ${text}`);
	}

	private forStderr(text: string): string {
		return this.options.color.stderr ? text : stripVTControlCharacters(text);
	}
}

/** Text a stranger wrote, as a wiki's name, unable to drive the terminal. */
export function plainText(text: string): string {
	return text.replace(/\p{Cc}/gu, "");
}

export function wantsColor(
	env: Env,
	isTerminal: boolean,
	flags: { json: boolean; noColor: boolean },
): boolean {
	if (flags.json || flags.noColor || env["NO_COLOR"]) return false;
	const forced = env["FORCE_COLOR"];
	if (forced) return forced !== "0" && forced !== "false";
	return isTerminal && env["TERM"] !== "dumb";
}
