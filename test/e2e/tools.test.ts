// The tools a real Pi's agents get from this server, by the MCP server the Pi adds of its own accord.

import { afterAll, beforeAll, expect, it } from "vitest";
import { startModel } from "../support/model.ts";
import { ask, becomeOwner, connectByCode, newPerson, openPi, type Person, startBrowser } from "../support/person.ts";
import { Cleanup, startPi, startServer, type TestServer } from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let me: Person;

beforeAll(async () => {
	server = await startServer(cleanup);
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
	await connectByCode(me, await startPi(cleanup, server, { models: await startModel(cleanup), asNew: true }));
	const frame = await openPi(me, server);
	await frame.getByText("Coding", { exact: true }).first().click();
});

afterAll(cleanup.run);

/** What tool `name` answers the session's agent. */
async function toolSays(name: string, args: object = {}): Promise<string> {
	const call = `const found = await api("mcp__radius"); return await tools.mcp__radius__${name}(${JSON.stringify(args)})`;
	return (await ask(me, `code: ${call}`, /Output:[\s\S]*\}/))[0]!;
}

it("an agent sees the Pis and machines there are", async () => {
	expect(await toolSays("pi_servers_list")).toContain('"online"');
});
