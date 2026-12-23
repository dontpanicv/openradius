// Which pages may use the owner's access to a private forward, and to a Pi's page.

import type { IncomingMessage } from "node:http";
import { describe, expect, it } from "vitest";
import { isOwnRequest, mayChangeWho, mayUseForward } from "../../src/domains/viewing/fetch-site.ts";
import { forOnePerson, programAnswerHeaders, programRequestHeaders } from "../../src/domains/viewing/headers.ts";

const settings = { tunnel: { scheme: "https:", suffix: "tun.example.com" } } as const;
const [mine, other] = ["a".repeat(32), "b".repeat(32)];
const at = (name: string) => `https://${name}.tun.example.com`;
const forward = at(`fwd--${mine}--web1`);

function asked(headers: Record<string, string>, method = "GET"): IncomingMessage {
	const rawHeaders = Object.entries(headers).flat();
	return { method, headers, rawHeaders } as unknown as IncomingMessage;
}

describe("a private forward", () => {
	const may = (headers: Record<string, string>, method = "GET", upgrade = false) =>
		mayUseForward(settings, asked(headers, method), forward, upgrade);

	it("takes all from its own pages and its computer's other private forwards", () => {
		for (const origin of [forward, at(`fwd--${mine}--api2`)]) {
			expect(may({ origin }, "POST")).toBe(true);
			expect(may({ origin }, "GET", true)).toBe(true);
			expect(may({ referer: `${origin}/a`, "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" })).toBe(true);
		}
	});

	it("takes nothing but a page's load from any other tunnel page", () => {
		for (const origin of [at(`fwd--${other}--web1`), at(`pub--${mine}--web1`), at(mine), at(other)]) {
			expect(may({ origin }, "POST")).toBe(false);
			expect(may({ origin }, "GET", true)).toBe(false);
			expect(may({ origin, "sec-fetch-mode": "cors" })).toBe(false);
			expect(may({ referer: `${origin}/`, "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" })).toBe(false);
			expect(may({ "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" })).toBe(false);
			expect(may({ referer: `${origin}/`, "sec-fetch-site": "same-site", "sec-fetch-mode": "navigate" })).toBe(true);
		}
	});

	it("takes a post back from a sign-in service, but no WebSocket", () => {
		const origin = "https://accounts.example.org";
		expect(may({ origin, "sec-fetch-site": "cross-site" }, "POST")).toBe(true);
		expect(may({ origin }, "GET", true)).toBe(false);
		expect(may({ origin: "null" }, "GET", true)).toBe(false);
	});
});

it("a Pi's page takes nothing from its own forwards", () => {
	const page = at(mine);
	expect(isOwnRequest(asked({ origin: forward }, "POST"), page, false)).toBe(false);
	expect(isOwnRequest(asked({ origin: forward }), page, true)).toBe(false);
	expect(isOwnRequest(asked({ origin: page }), page, true)).toBe(true);
});

describe("a forward's program", () => {
	it("gets its own cookies, never this server's", () => {
		const cookie = "a=1; __Host-openradius.view=secret; b=2; openradius.view=x";
		expect(programRequestHeaders(asked({ cookie, "x-radius-admit": "1", via: "p" }))).toEqual([["cookie", "a=1; b=2"]]);
		expect(programRequestHeaders(asked({ cookie: "openradius.view=x" }))).toEqual([]);
	});

	it("sets cookies for its own address alone", () => {
		const given = [
			["Set-Cookie", "a=1; Path=/; Domain=.tun.example.com; Secure"],
			["set-cookie", "__Host-openradius.view=theirs; Path=/; Secure"],
			["Clear-Site-Data", '"*"'],
			["Connection", "close"],
			["x-kept", "yes"],
		] as const;
		expect(programAnswerHeaders(given)).toEqual([
			["Set-Cookie", "a=1; Path=/; Secure"],
			["x-kept", "yes"],
		]);
	});
});

describe("who this browser is at an origin", () => {
	const shell = "https://app.example.com";
	const may = (headers: Record<string, string>) => mayChangeWho(asked(headers), shell);

	it("changes for the web app, the origin itself, the address bar and programs", () => {
		expect(may({})).toBe(true);
		expect(may({ "sec-fetch-site": "none" })).toBe(true);
		expect(may({ "sec-fetch-site": "same-origin" })).toBe(true);
		expect(may({ "sec-fetch-site": "same-site", referer: `${shell}/` })).toBe(true);
	});

	it("changes for no other page, whatever it leaves out", () => {
		const load = { "sec-fetch-mode": "navigate" };
		const others: Record<string, string>[] = [
			{},
			{ referer: `${at(other)}/` },
			{ origin: "null" },
			{ referer: `${shell}.evil.example/` },
		];
		for (const from of others) {
			expect(may({ "sec-fetch-site": "same-site", ...load, ...from })).toBe(false);
		}
		expect(may({ "sec-fetch-site": "cross-site", ...load, referer: `${shell}/` })).toBe(false);
	});
});

describe("a program's cookie", () => {
	const kept = (value: string) => programAnswerHeaders([["set-cookie", value]]).map(([, cookie]) => cookie);

	it("is its host's alone, however its attributes are written", () => {
		for (const domain of ["Domain=example.com", "domain =example.com", "DOMAIN\t= example.com", " Domain", "Domain="]) {
			expect(kept(`a=b; ${domain}; Path=/x; Secure`)).toEqual(["a=b; Path=/x; Secure"]);
		}
		expect(kept("domain=mine; Path=/")).toEqual(["domain=mine; Path=/"]);
	});

	it("is never one of this server's", () => {
		for (const value of [
			" openradius.view=x",
			"OpenRadius.view=x",
			"__Host-openradius.guest =x",
			"=openradius.view=x",
			"openradius.view",
		]) {
			expect(kept(value)).toEqual([]);
		}
	});
});

describe("where a visitor is", () => {
	it("is nothing a visitor can say", () => {
		const names = ["x-forwarded-for", "x-forwarded", "forwarded", "x-real-ip", "true-client-ip", "cf-connecting-ip"];
		const more = [
			"x-client-ip",
			"client-ip",
			"fastly-client-ip",
			"x-cluster-client-ip",
			"x-original-forwarded-for",
			"via",
		];
		const headers = Object.fromEntries([...names, ...more].map((name) => [name, "1.2.3.4"]));
		expect(programRequestHeaders(asked({ ...headers, "x-client": "kept" }))).toEqual([["x-client", "kept"]]);
	});
});

describe("an answer for one person", () => {
	const caching = (...values: string[]) =>
		forOnePerson([["x-kept", "yes"], ...values.map((value): [string, string] => ["Cache-Control", value])]);

	it("is kept by their browser as its program says, and by nobody else", () => {
		expect(caching()).toEqual([
			["x-kept", "yes"],
			["cache-control", "private"],
		]);
		expect(caching("public, max-age=600, immutable").at(-1)).toEqual([
			"cache-control",
			"private, max-age=600, immutable",
		]);
		expect(caching("no-store").at(-1)).toEqual(["cache-control", "private, no-store"]);
		expect(caching("PUBLIC", "s-maxage=9, max-age=1").at(-1)).toEqual(["cache-control", "private, max-age=1"]);
	});
});
