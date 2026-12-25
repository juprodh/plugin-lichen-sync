import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import type { Client } from "@atcute/client";
import { lichenAppview } from "@lichen-wiki/sync/appview";
import { readTokens } from "@lichen-wiki/sync/read-tokens";
import { version } from "../package.json";
import { type Account, accountPds, accountTokenSession } from "./account.ts";
import { type Ask, isUnattended, terminalAsk } from "./ask.ts";
import { closest } from "./closest.ts";
import type { Command, Context, Options } from "./command.ts";
import { list } from "./commands/list.ts";
import { login } from "./commands/login.ts";
import { logout } from "./commands/logout.ts";
import { newWiki } from "./commands/new.ts";
import { restore } from "./commands/restore.ts";
import { status } from "./commands/status.ts";
import { sync } from "./commands/sync.ts";
import { CliError, toCliError } from "./errors.ts";
import { commandHelp, overview } from "./help.ts";
import { Output, type Writer, wantsColor } from "./output.ts";

export interface Terminal {
	readonly stdout: Writer;
	readonly stderr: Writer;
	readonly stdoutIsTerminal: boolean;
	readonly stderrIsTerminal: boolean;
	readonly columns: number;
	readonly env: Readonly<Record<string, string | undefined>>;
	readonly cwd: string;
	/** What runs lichen here, as hints repeat it. */
	readonly self: string;
	/** Tests answer questions themselves; null asks the terminal when someone can answer. */
	readonly ask?: Ask | null;
	readonly appview?: Client;
	readonly pds?: (account: Account) => Promise<Client>;
}

// Apart from 1, which a sync that ran and left a difference exits with.
const COULD_NOT_RUN = 2;

const COMMANDS: Readonly<Record<string, Command>> = {
	login,
	logout,
	list,
	new: newWiki,
	sync,
	status,
	restore,
};

const SHARED: Options = {
	json: { type: "boolean", about: "Print the result as JSON" },
	"no-input": { type: "boolean", about: "Never ask a question" },
	"no-color": { type: "boolean", about: "Print without color" },
	help: { type: "boolean", short: "h", about: "Show this help" },
};

export async function run(
	argv: readonly string[],
	terminal: Terminal,
): Promise<number> {
	const out = outputFor(argv, terminal);
	try {
		return await dispatch(argv, terminal, out);
	} catch (err) {
		out.error(toCliError(err));
		return COULD_NOT_RUN;
	} finally {
		out.done();
	}
}

function outputFor(argv: readonly string[], terminal: Terminal): Output {
	const { env, stdout, stderr, stderrIsTerminal, columns } = terminal;
	const flags = {
		json: argv.includes("--json"),
		noColor: argv.includes("--no-color"),
	};
	const color = {
		stdout: wantsColor(env, terminal.stdoutIsTerminal, flags),
		stderr: wantsColor(env, stderrIsTerminal, flags),
	};
	return new Output({
		stdout,
		stderr,
		json: flags.json,
		color,
		effects: color.stderr && stderrIsTerminal && !isUnattended(env),
		columns,
		width: terminal.stdoutIsTerminal ? columns : null,
	});
}

async function dispatch(
	argv: readonly string[],
	terminal: Terminal,
	out: Output,
): Promise<number> {
	const { env, self } = terminal;
	const at = argv.findIndex((arg) => !arg.startsWith("-"));
	const before = at === -1 ? argv : argv.slice(0, at);
	if (before.includes("--version") || before.includes("-v")) {
		out.text(version);
		return 0;
	}
	// `lichen help sync` is `lichen sync --help`.
	const asksHelp = argv[at] === "help";
	const name = asksHelp ? argv[at + 1] : argv[at];
	const rest = asksHelp ? ["--help"] : argv.slice(at + 1);
	if (at === -1 || name === undefined) {
		parse(before, SHARED, self);
		out.text(overview(COMMANDS));
		return 0;
	}
	const command = Object.hasOwn(COMMANDS, name) ? COMMANDS[name] : undefined;
	if (!command) {
		throw new CliError(
			"usage",
			`Unknown command "${name}", ${didYouMean(name.toLowerCase(), Object.keys(COMMANDS)) ?? `see: ${self} --help`}`,
		);
	}

	const { values, positionals } = parse(
		[...before, ...rest],
		{ ...SHARED, ...command.options },
		`${self} ${name}`,
		command.examples,
	);
	if (values["help"]) {
		out.text(commandHelp(name, command, SHARED));
		return 0;
	}
	if (positionals.length > command.maxArgs) {
		const extra = positionals.slice(command.maxArgs).join(" ");
		throw new CliError(
			"usage",
			`Too many arguments: ${extra}, see: ${self} ${name} --help`,
		);
	}
	const context: Context = {
		out,
		ask:
			terminal.ask === undefined
				? terminalAsk(env, values["no-input"] === true, (question) =>
						out.question(question),
					)
				: terminal.ask,
		appview:
			terminal.appview ??
			lichenAppview({
				token: readTokens(() => accountTokenSession(env)),
				sleep,
				onWait: (seconds) =>
					out.warn(`Lichen is limiting requests, continuing in ${seconds} s`),
			}),
		pds: terminal.pds ?? ((account) => accountPds(account, self)),
		cwd: terminal.cwd,
		env,
		self,
	};
	return await command.run(context, { values, positionals });
}

function parse(
	args: readonly string[],
	options: Options,
	typed: string,
	examples: Command["examples"] = [],
) {
	let parsed: ReturnType<typeof parseOptions>;
	try {
		parsed = parseOptions(args, options);
	} catch (err) {
		throw new CliError("usage", badOption(err, options, typed, examples));
	}
	const { values, positionals, tokens } = parsed;
	const valued = tokens.flatMap((token) =>
		token.kind === "option" && token.value !== undefined ? [token.name] : [],
	);
	const twice = valued.find((name, i) => valued.indexOf(name) !== i);
	if (twice) throw new CliError("usage", `--${twice} is given twice`);
	return { values, positionals };
}

function parseOptions(args: readonly string[], options: Options) {
	return parseArgs({
		args: [...args],
		options,
		allowPositionals: true,
		tokens: true,
	});
}

function badOption(
	err: unknown,
	options: Options,
	typed: string,
	examples: Command["examples"],
): string {
	const { code, message } = err as NodeJS.ErrnoException;
	const see = `see: ${typed} --help`;
	const flag = message.match(/'(?:-\w, )?(--?[\w-]+)/)?.[1];
	if (code === "ERR_PARSE_ARGS_UNKNOWN_OPTION" && flag) {
		const flags = Object.keys(options).map((name) => `--${name}`);
		return `Unknown option ${flag}, ${didYouMean(flag, flags) ?? see}`;
	}
	if (code === "ERR_PARSE_ARGS_INVALID_OPTION_VALUE" && flag) {
		if (message.includes("not take an argument")) {
			return `${flag} takes no value, ${see}`;
		}
		const example = examples.find(([args]) =>
			spellings(flag, options).some((spelled) => args.includes(` ${spelled} `)),
		);
		return example
			? `${flag} needs a value, as in: lichen ${example[0]}`
			: `${flag} needs a value, ${see}`;
	}
	return `${message.split("\n")[0]}, ${see}`;
}

function spellings(flag: string, options: Options): string[] {
	const found = Object.entries(options).find(
		([name, { short }]) => flag === `--${name}` || flag === `-${short}`,
	);
	if (!found) return [flag];
	const [name, { short }] = found;
	return short ? [`--${name}`, `-${short}`] : [`--${name}`];
}

function didYouMean(typed: string, known: readonly string[]): string | null {
	const near = closest(typed, known);
	return near && `did you mean ${near}?`;
}
