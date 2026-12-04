import { describe, expect, test } from "bun:test";
import type { FetchHandler } from "@atcute/client";
import {
	readHandler,
	waitOutRateLimits,
	withReadTokens,
} from "../src/appview.ts";

/** Answers each request with the next reply, the last one again once they run out. */
function limited(...replies: (() => Response)[]) {
	const waits: number[] = [];
	let requests = 0;
	const handler = waitOutRateLimits(
		async () => {
			const reply = replies[Math.min(requests++, replies.length - 1)];
			if (!reply) throw new Error("no reply");
			return reply();
		},
		{
			sleep: async (ms) => {
				waits.push(ms);
			},
		},
	);
	const read = async () =>
		(await handler("/xrpc/wiki.lichen.getNote", { method: "GET" })).status;
	return { read, waits, requests: () => requests };
}

const ok = () => new Response("{}");
const refused = (retryAfter?: string) => () =>
	new Response("{}", {
		status: 429,
		headers: retryAfter ? { "retry-after": retryAfter } : {},
	});

describe("waitOutRateLimits", () => {
	test("reads again once the wait it was given is over", async () => {
		const { read, waits } = limited(refused("42"), ok);
		expect(await read()).toBe(200);
		expect(waits).toEqual([42_000]);
	});

	test("waits a minute when not told how long", async () => {
		const { read, waits } = limited(refused(), ok);
		expect(await read()).toBe(200);
		expect(waits).toEqual([60_000]);
	});

	test("gives up after three waits", async () => {
		const { read, waits, requests } = limited(refused("1"));
		expect(await read()).toBe(429);
		expect(waits).toHaveLength(3);
		expect(requests()).toBe(4);
	});

	test("leaves a wait longer than two minutes to the reader", async () => {
		const { read, waits } = limited(refused("3600"), ok);
		expect(await read()).toBe(429);
		expect(waits).toEqual([]);
	});

	test("passes any other refusal on at once", async () => {
		const { read, waits } = limited(() => new Response("{}", { status: 400 }));
		expect(await read()).toBe(400);
		expect(waits).toEqual([]);
	});
});

function recordingFetch() {
	const sent: { pathname: string; authorization: string | null }[] = [];
	const fetch: FetchHandler = async (pathname, init) => {
		sent.push({
			pathname,
			authorization: new Headers(init.headers).get("authorization"),
		});
		return new Response("{}");
	};
	return { fetch, sent };
}

test("a read carries the token for its method", async () => {
	const { fetch, sent } = recordingFetch();
	const asked: string[] = [];
	const handler = withReadTokens(fetch, async (lxm) => {
		asked.push(lxm);
		return "tok";
	});
	await handler("/xrpc/wiki.lichen.listNotes?wiki=at%3A%2F%2Fx", {
		method: "get",
		headers: { accept: "application/json" },
	});
	expect(asked).toEqual(["wiki.lichen.listNotes"]);
	expect(sent[0]?.authorization).toBe("Bearer tok");
});

test("a read with no token goes as no one's", async () => {
	const { fetch, sent } = recordingFetch();
	await withReadTokens(fetch, async () => null)("/xrpc/wiki.lichen.getWiki", {
		method: "get",
	});
	expect(sent[0]?.authorization).toBe(null);
});

test("a read sent again after a wait asks for its token again", async () => {
	const sent: (string | null)[] = [];
	let asked = 0;
	const handler = readHandler(
		async (_pathname, init) => {
			sent.push(new Headers(init.headers).get("authorization"));
			return new Response("{}", { status: sent.length === 1 ? 429 : 200 });
		},
		{ token: async () => `token-${++asked}`, sleep: async () => {} },
	);
	await handler("/xrpc/wiki.lichen.getNote", { method: "get" });
	expect(sent).toEqual(["Bearer token-1", "Bearer token-2"]);
});
