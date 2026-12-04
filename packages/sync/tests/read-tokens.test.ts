import { describe, expect, test } from "bun:test";
import { Client } from "@atcute/client";
import type { Did } from "@atcute/lexicons/syntax";
import { syncPluginClientMetadata } from "@lichen-wiki/client/sync-plugin-oauth";
import { LICHEN_ORIGIN } from "../src/appview.ts";
import { readTokens, type TokenSession } from "../src/read-tokens.ts";

const ALICE = "did:plc:alice";
const BOB = "did:plc:bob";
const SCOPE = syncPluginClientMetadata(LICHEN_ORIGIN).scope;
const SET_ONLY = "atproto include:wiki.lichen.permissions";

/** A PDS that hands out numbered tokens, recording what each was asked for. */
function fakePds() {
	const asked: URLSearchParams[] = [];
	const client = new Client({
		handler: async (pathname) => {
			const url = new URL(pathname, "https://pds.test");
			asked.push(url.searchParams);
			return new Response(JSON.stringify({ token: `t${asked.length}` }), {
				headers: { "content-type": "application/json" },
			});
		},
	});
	return { client, asked };
}

function sessionOf(
	did: Did,
	pds: Client,
	scope = SCOPE,
): () => Promise<TokenSession> {
	return async () => ({ did, scope, pds: async () => pds });
}

describe("readTokens", () => {
	test("asks the PDS for a token addressed to lichen.wiki for the method", async () => {
		const pds = fakePds();
		const token = readTokens(sessionOf(ALICE, pds.client));
		expect(await token("wiki.lichen.getWiki")).toBe("t1");
		const [params] = pds.asked;
		expect(params?.get("aud")).toBe("did:web:lichen.wiki#lichen_appview");
		expect(params?.get("lxm")).toBe("wiki.lichen.getWiki");
	});

	test("keeps a token for its method's reads until shortly before it expires", async () => {
		const pds = fakePds();
		let clock = 1_000_000;
		const token = readTokens(sessionOf(ALICE, pds.client), () => clock);
		await token("wiki.lichen.listNotes");
		expect(await token("wiki.lichen.listNotes")).toBe("t1");
		expect(await token("wiki.lichen.getNote")).toBe("t2");
		clock += 3 * 60_000;
		expect(await token("wiki.lichen.listNotes")).toBe("t3");
	});

	test("asks for a lifetime lichen.wiki accepts", async () => {
		const pds = fakePds();
		const clock = 1_000_000;
		await readTokens(
			sessionOf(ALICE, pds.client),
			() => clock,
		)("wiki.lichen.getWiki");
		const exp = Number(pds.asked[0]?.get("exp"));
		expect(exp - clock / 1000).toBeLessThanOrEqual(5 * 60);
	});

	test("asks once for reads sent together", async () => {
		const pds = fakePds();
		const token = readTokens(sessionOf(ALICE, pds.client));
		const tokens = await Promise.all([
			token("wiki.lichen.getNote"),
			token("wiki.lichen.getNote"),
		]);
		expect(tokens).toEqual(["t1", "t1"]);
		expect(pds.asked).toHaveLength(1);
	});

	test("restores the session once for reads of several methods sent together", async () => {
		const pds = fakePds();
		let restores = 0;
		const token = readTokens(async () => ({
			did: ALICE,
			scope: SCOPE,
			pds: async () => {
				restores++;
				return pds.client;
			},
		}));
		await Promise.all([
			token("wiki.lichen.getWiki"),
			token("wiki.lichen.listNotes"),
		]);
		expect(restores).toBe(1);
	});

	test("keeps each account's tokens apart", async () => {
		const pds = fakePds();
		let session = sessionOf(ALICE, pds.client);
		const token = readTokens(() => session());
		await token("wiki.lichen.getWiki");
		session = sessionOf(BOB, pds.client);
		expect(await token("wiki.lichen.getWiki")).toBe("t2");
	});

	test("asks again after the PDS refuses", async () => {
		let refuse = true;
		const pds = new Client({
			handler: async () =>
				refuse
					? new Response(JSON.stringify({ error: "InternalServerError" }), {
							status: 500,
							headers: { "content-type": "application/json" },
						})
					: new Response(JSON.stringify({ token: "fresh" }), {
							headers: { "content-type": "application/json" },
						}),
		});
		const token = readTokens(sessionOf(ALICE, pds));
		await expect(token("wiki.lichen.getWiki")).rejects.toThrow();
		refuse = false;
		expect(await token("wiki.lichen.getWiki")).toBe("fresh");
	});

	test("asks again once a lapsed session is restored", async () => {
		const pds = fakePds();
		let lapsed = true;
		const token = readTokens(async () => ({
			did: ALICE,
			scope: SCOPE,
			pds: async () => {
				if (lapsed) throw new Error("lapsed");
				return pds.client;
			},
		}));
		expect(await token("wiki.lichen.getWiki")).toBe(null);
		lapsed = false;
		expect(await token("wiki.lichen.getWiki")).toBe("t1");
	});

	describe("reads as no one", () => {
		test("when signed out", async () => {
			expect(await readTokens(async () => null)("wiki.lichen.getWiki")).toBe(
				null,
			);
		});

		test("when the session was granted before the scope asked for tokens", async () => {
			const pds = fakePds();
			const token = readTokens(sessionOf(ALICE, pds.client, SET_ONLY));
			expect(await token("wiki.lichen.getWiki")).toBe(null);
			expect(pds.asked).toHaveLength(0);
		});

		test("when the session has lapsed", async () => {
			const token = readTokens(async () => ({
				did: ALICE,
				scope: SCOPE,
				pds: () => Promise.reject(new Error("lapsed")),
			}));
			expect(await token("wiki.lichen.getWiki")).toBe(null);
		});
	});
});
