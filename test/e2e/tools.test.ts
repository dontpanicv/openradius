// The tools a real Pi's agents get from this server, by the MCP server the Pi adds of its own accord.

import { afterAll, beforeAll, expect, it } from "vitest";
import { startModel } from "../support/model.ts";
import { ask, becomeOwner, connectByCode, newPerson, openPi, type Person, startBrowser } from "../support/person.ts";
import { Cleanup, startPi, startServer, type TestServer } from "../support/processes.ts";

/** The address of a real SearXNG, when there is one to test with. */
const { SEARXNG } = process.env;

const cleanup = new Cleanup();
let server: TestServer;
let me: Person;

beforeAll(async () => {
	server = await startServer(cleanup, SEARXNG === undefined ? {} : { OPENRADIUS_SEARXNG: SEARXNG });
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
	await connectByCode(me, await startPi(cleanup, server, { models: await startModel(cleanup), asNew: true }));
	const frame = await openPi(me, server);
	await frame.getByText("Coding", { exact: true }).first().click();
});

afterAll(cleanup.run);

let calls = 0;

/** What tool `name` answers the session's agent. */
async function toolSays(name: string, args: object = {}): Promise<string> {
	const [start, end] = [`answer ${++calls}: `, ` end ${calls}`];
	const answer = `JSON.stringify(await tools.mcp__radius__${name}(${JSON.stringify(args)}))`;
	// The model says it word by word: it is whole once its end is there.
	const whole = new RegExp(`${start}\\{[\\s\\S]*?${end}`);
	return (await ask(me, `code: return "${start}" + ${answer} + "${end}"`, whole))[0]!;
}

it("an agent sees the Pis and machines there are", async () => {
	expect(await toolSays("pi_servers_list")).toContain('"online"');
});

it.runIf(SEARXNG)("an agent searches the web", async () => {
	expect(await toolSays("tools_webSearch_run", { query: "sqlite wal mode", maxResults: 5 })).toContain("sqlite.org");
});
