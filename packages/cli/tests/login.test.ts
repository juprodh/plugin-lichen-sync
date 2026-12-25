import { expect, test } from "bun:test";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	browserAnswer,
	listenForCallback,
	pastedAnswer,
} from "../src/loopback-oauth.ts";
import { readSessionFile, writeSessionFile } from "../src/session-file.ts";
import { lichen } from "./terminal.ts";

test("takes the authorization response the browser brings back, and only that", async () => {
	const callback = await listenForCallback(60_000);
	try {
		const elsewhere = new URL("/favicon.ico", callback.redirectUri);
		expect((await fetch(elsewhere)).status).toBe(404);

		const page = await fetch(`${callback.redirectUri}?code=abc&state=xyz`);

		expect(page.status).toBe(200);
		expect(Object.fromEntries(await callback.params)).toEqual({
			code: "abc",
			state: "xyz",
		});
	} finally {
		callback.close();
	}
});

test("takes the address pasted from a browser on another machine", async () => {
	const callback = await listenForCallback(60_000);
	try {
		const answer = await browserAnswer(callback, async (redirectUri) =>
			pastedAnswer(`${redirectUri}?code=abc&state=xyz`, redirectUri),
		);

		expect(Object.fromEntries(answer)).toEqual({ code: "abc", state: "xyz" });
	} finally {
		callback.close();
	}
});

test("takes the question back once the browser answers by itself", async () => {
	const callback = await listenForCallback(60_000);
	try {
		let question: AbortSignal | undefined;
		const answer = browserAnswer(callback, (_, signal) => {
			question = signal;
			return new Promise(() => {});
		});
		expect(question?.aborted).toBe(false);

		await fetch(`${callback.redirectUri}?code=abc&state=xyz`);

		expect((await answer).get("code")).toBe("abc");
		expect(question?.aborted).toBe(true);
	} finally {
		callback.close();
	}
});

test.each([
	["nothing", ""],
	["another login's address", "http://127.0.0.1:1/callback?code=abc"],
	[
		"the login page's address",
		"https://bsky.social/oauth/authorize?client_id=x",
	],
	["an address with no answer", "http://127.0.0.1:4321/callback"],
])("refuses %s pasted for the browser's answer", (_, typed) => {
	expect(() => pastedAnswer(typed, "http://127.0.0.1:4321/callback")).toThrow(
		"it starts with http://127.0.0.1:4321/callback?",
	);
});

test("gives up when the browser never answers", async () => {
	const callback = await listenForCallback(10);
	try {
		await expect(callback.params).rejects.toThrow("No answer from the browser");
	} finally {
		callback.close();
	}
});

test("asks for the account when no one can be asked, exiting 2", async () => {
	const { code, stderr } = await lichen(["login"]);

	expect(code).toBe(2);
	expect(stderr).toContain("lichen login alice.bsky.social");
});

test("signs out with no session to end, removing the file", async () => {
	const home = await mkdtemp(join(tmpdir(), "lichen-"));
	const dir = join(home, "lichen");
	await writeSessionFile(dir, {
		redirectUri: "http://127.0.0.1:4321/callback",
		sessions: {},
	});

	const { code, stdout } = await lichen(["logout", "--json"], {
		env: { XDG_CONFIG_HOME: home },
	});

	expect(code).toBe(0);
	expect(JSON.parse(stdout)).toEqual({ loggedOut: null });
	expect(await readSessionFile(dir)).toBeNull();
});

test.each([
	["alice", "did you mean alice.bsky.social?"],
	["alice@example.com", "is an email, use a handle"],
	["alice smith", "it should look like alice.bsky.social"],
])("says how to write a handle instead of %p", async (typed, help) => {
	const { code, stderr } = await lichen(["login", typed]);

	expect(code).toBe(2);
	expect(stderr).toContain(help);
});
