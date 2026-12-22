// The MCP endpoint, as a Pi's client calls it.

import { randomUUID } from "node:crypto";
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
