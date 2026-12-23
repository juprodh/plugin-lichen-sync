import { expect, test } from "bun:test";
import { Client } from "@atcute/client";
import { version } from "../package.json";
import { invocation } from "../src/invocation.ts";
import { plainText, wantsColor } from "../src/output.ts";
import { paint } from "../src/theme.ts";
import { lichen } from "./terminal.ts";

const errorCode = (stdout: string): string =>
	(JSON.parse(stdout) as { error: { code: string } }).error.code;

const failing = (handler: () => Promise<Response>) => new Client({ handler });

test("prints its version", async () => {
	expect(await lichen(["--version"])).toMatchObject({
		code: 0,
		stdout: `${version}\n`,
	});
});

test("refuses an unknown command on stderr, exiting 2", async () => {
	const { code, stdout, stderr } = await lichen(["frobnicate"]);

	expect(code).toBe(2);
	expect(stdout).toBe("");
	expect(stderr).toContain('Unknown command "frobnicate", see: lichen --help');
});

test("names the closest command or option to a mistyped one", async () => {
	expect((await lichen(["sycn"])).stderr).toContain("did you mean sync?");
	expect((await lichen(["sync", "--mesage"])).stderr).toContain(
		"Unknown option --mesage, did you mean --message?",
	);
});

test("refuses an argument too many rather than leaving it out", async () => {
	const { code, stderr } = await lichen(["login", "a.test", "Planting"]);

	expect(code).toBe(2);
	expect(stderr).toContain(
		"Too many arguments: Planting, see: lichen login --help",
	);
});

test("shows how to write an option left without its value", async () => {
	for (const flag of ["-m", "--message"]) {
		const { code, stderr } = await lichen(["sync", flag]);
		expect(code).toBe(2);
		expect(stderr).toContain(" needs a value, as in: lichen sync -m ");
	}
	expect((await lichen(["new", "--address"])).stderr).toContain(
		"--address needs a value, see: lichen new --help",
	);
	expect((await lichen(["list", "--all=moss"])).stderr).toContain(
		"--all takes no value",
	);
});

test("shows a command's help however it is asked for", async () => {
	const { code, stdout } = await lichen(["sync", "--help"]);

	expect(code).toBe(0);
	expect(stdout).toContain("-m, --message <text>");
	expect(stdout).toContain("--json");
	expect((await lichen(["help", "sync"])).stdout).toBe(stdout);
	expect((await lichen(["help"])).stdout).toBe((await lichen([])).stdout);
});

test("takes the shared options before the command too", async () => {
	const { code, stdout } = await lichen(["--json", "login"]);

	expect(code).toBe(2);
	expect(errorCode(stdout)).toBe("usage");
});

test("under --json, gives an error as the one document on stdout, and in words on stderr", async () => {
	const { code, stdout, stderr } = await lichen(["list", "--json"], {
		env: { XDG_CONFIG_HOME: "/nowhere" },
	});

	expect(code).toBe(2);
	const message =
		"Not logged in, run: lichen login, or list public wikis: lichen list --all";
	expect(JSON.parse(stdout)).toEqual({
		error: { code: "not-logged-in", message },
	});
	expect(stderr).toBe(`Error: ${message}\n`);
});

test("tells failures worth a retry from the rest", async () => {
	const cases = [
		[
			async () => {
				throw new TypeError("fetch failed", { cause: new Error("ENOTFOUND") });
			},
			"unreachable",
		],
		[async () => new Response("", { status: 502 }), "unreachable"],
		[async () => new Response("", { status: 429 }), "rate-limited"],
		[async () => new Response("", { status: 500 }), "failed"],
	] as const;
	for (const [handler, code] of cases) {
		const { stdout } = await lichen(["list", "--all", "--json"], {
			appview: failing(handler),
			env: { XDG_CONFIG_HOME: "/nowhere" },
		});
		expect(errorCode(stdout)).toBe(code);
	}
});

test("repeats in hints what ran it", async () => {
	expect(invocation("/home/a/.npm/_npx/1f/node_modules/.bin/lichen")).toBe(
		"npx lichen-wiki",
	);
	expect(
		invocation("/home/a/.cache/.bunx-1000/lichen-wiki@latest/lichen.js"),
	).toBe("bunx lichen-wiki");
	expect(invocation("/usr/local/bin/lichen")).toBe("lichen");

	const { stderr } = await lichen(["list"], {
		env: { XDG_CONFIG_HOME: "/nowhere" },
		self: "npx lichen-wiki",
	});
	expect(stderr).toContain("run: npx lichen-wiki login");
});

test("colors only a terminal, unless told otherwise", () => {
	const flags = { json: false, noColor: false };
	expect(wantsColor({}, true, flags)).toBe(true);
	expect(wantsColor({}, false, flags)).toBe(false);
	expect(wantsColor({ TERM: "dumb" }, true, flags)).toBe(false);
	expect(wantsColor({ FORCE_COLOR: "1" }, false, flags)).toBe(true);
	expect(wantsColor({ FORCE_COLOR: "0" }, true, flags)).toBe(false);
	expect(wantsColor({ NO_COLOR: "1" }, true, flags)).toBe(false);
	expect(wantsColor({}, true, { ...flags, noColor: true })).toBe(false);
	expect(wantsColor({ FORCE_COLOR: "1" }, true, { ...flags, json: true })).toBe(
		false,
	);
});

test("colors each stream by whether it is a terminal", async () => {
	const { stdout, stderr } = await lichen(["sycn"], { stderrIsTerminal: true });
	expect(stdout).toBe("");
	expect(stderr).toContain(paint("error", "Error:"));

	const help = await lichen([], { stderrIsTerminal: true });
	expect(help.stdout).not.toContain("\u001B");
});

test("keeps a wiki's name from driving the terminal", () => {
	expect(plainText("Gar\u001B[2Jden\u0007\r")).toBe("Gar[2Jden");
});
