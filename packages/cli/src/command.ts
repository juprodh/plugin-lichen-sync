import type { Client } from "@atcute/client";
import type { Account } from "./account.ts";
import type { Ask } from "./ask.ts";
import type { Output } from "./output.ts";

export interface Context {
	readonly out: Output;
	readonly ask: Ask | null;
	readonly appview: Client;
	/** The account's PDS, signed in as it. */
	readonly pds: (account: Account) => Promise<Client>;
	readonly cwd: string;
	readonly env: Readonly<Record<string, string | undefined>>;
	/** What runs lichen here, for a hint to paste: `lichen`, or `npx @lichen-wiki/cli`. */
	readonly self: string;
}

interface Parsed {
	readonly values: Readonly<Record<string, string | boolean | undefined>>;
	readonly positionals: readonly string[];
}

/** An option as `parseArgs` takes it, with what help says of it. */
interface Option {
	readonly type: "string" | "boolean";
	readonly short?: string;
	/** What it takes, as help shows it. */
	readonly value?: string;
	readonly about: string;
}

export type Options = Readonly<Record<string, Option>>;

export interface Command {
	/** Its arguments, as help names them. */
	readonly args: string;
	readonly maxArgs: number;
	/** One line, for the list of commands. */
	readonly summary: string;
	/** What its own help adds. */
	readonly details: string;
	readonly options: Options;
	readonly examples: readonly (readonly [args: string, what: string])[];
	/** The exit code: 0, or 1 when a sync leaves the folder and the wiki apart. A command that cannot run throws. */
	run(context: Context, args: Parsed): Promise<0 | 1>;
}
