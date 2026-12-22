// The MCP endpoint, as a Pi's client calls it.

import { randomUUID } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type App, connected, startApp } from "../support/app.ts";
import { callTool, listTools, mcp } from "../support/mcp.ts";

let app: App;
let ann: string;

beforeAll(async () => {
	app = await startApp();
	ann = app.person("ann");
});

afterAll(() => app.stop());

describe("web search", () => {
	/** A SearXNG that answers with `body`. */
	async function searxng(body: () => { status?: number; text: string }) {
		const asked: URL[] = [];
		const engine = createServer((request, response) => {
			asked.push(new URL(request.url!, "http://engine"));
			const { status = 200, text } = body();
			response.writeHead(status).end(text);
		});
		await new Promise<void>((resolve) => engine.listen(0, "127.0.0.1", resolve));
		const url = `http://127.0.0.1:${(engine.address() as AddressInfo).port}/sub/`;
		const server = await startApp({ OPENRADIUS_SEARXNG: url });
		const token = server.tokens(server.person("ann")).access;
		const stop = async () => {
			engine.close();
			await server.stop();
		};
		return { asked, stop, find: (args: object) => callTool(server, token, "tools_webSearch_run", args) };
	}

	it("is a tool only where it is set up", async () => {
		expect(await listTools(app, app.tokens(ann).access)).not.toContain("tools_webSearch_run");
	});

	it("gives pages, cut to size, and says why there are none", async () => {
		const page = { url: "https://example.com/a", title: "A", content: "x".repeat(5_000), publishedDate: null };
		const others = [{ url: "javascript:alert(1)", title: "B" }, ...Array(30).fill(page)];
		let answer: { status?: number; text: string } = { text: JSON.stringify({ results: [page, ...others] }) };
		const { asked, find, stop } = await searxng(() => answer);
		const found = (await find({ query: "a & b", maxResults: 3 })) as { results: object[] };
		expect(found.results).toEqual(Array(3).fill({ url: page.url, title: "A", text: "x".repeat(1_000) }));
		expect(asked[0]?.pathname).toBe("/sub/search");
		expect(Object.fromEntries(asked[0]!.searchParams)).toEqual({ q: "a & b", format: "json" });
		answer = { text: "<html>" };
		await expect(find({ query: "a" })).rejects.toThrow("can't be read");
		answer = { status: 403, text: "" };
		await expect(find({ query: "a" })).rejects.toThrow("must allow the format json");
		answer = { text: "x".repeat(3 * 1024 * 1024) };
		await expect(find({ query: "a" })).rejects.toThrow("too long");
		await expect(find({ query: " " })).rejects.toThrow();
		answer = { text: JSON.stringify({ results: [] }) };
		for (let more = 0; more < 56; more++) await find({ query: "a" });
		await expect(find({ query: "a" })).rejects.toThrow("Too many searches");
		await stop();
	});
});

describe("tools", () => {
	it("are for a Pi's sign-in alone", async () => {
		const nobody = await mcp(app, undefined, "tools/list");
		expect(nobody.status).toBe(401);
		const machine = app.tokens(ann, "pi-env", randomUUID());
		expect((await mcp(app, machine.access, "tools/list")).status).toBe(403);
		expect(await listTools(app, app.tokens(ann).access)).toEqual(
			expect.arrayContaining(["context_read", "members_list", "pi_servers_list"]),
		);
	});

	it("say what their caller may see, and no more", async () => {
		const ben = app.person("ben");
		const [mine, theirs] = [randomUUID(), randomUUID()];
		const host = await connected(app, app.tokens(ann).access, { server: mine });
		await connected(app, app.tokens(ben).access, { server: theirs });
		const listed = (await callTool(app, app.tokens(ann).access, "pi_servers_list")) as { servers: object[] };
		expect(listed.servers).toMatchObject([{ serverId: mine, kind: "pi", status: "online", shared: false }]);
		expect(await callTool(app, app.tokens(ben).access, "context_read")).toMatchObject({ userId: ben, name: "ben" });
		host.close();
	});
});
