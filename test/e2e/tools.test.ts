// The tools a real Pi's agents get from this server, by the MCP server the Pi adds of its own accord.

import { afterAll, beforeAll, expect, it } from "vitest";
import { startModel } from "../support/model.ts";
import {
	ask,
	becomeMember,
	becomeOwner,
	connectByCode,
	newPerson,
	openPi,
	type Person,
	startBrowser,
} from "../support/person.ts";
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

/** Publishes a page through the agent; its link. */
async function publish(args: object): Promise<string> {
	const said = await toolSays("artifacts_create", args);
	return /http[^"\\]*\/artifact\/[0-9a-f]{24}/.exec(said)![0];
}

it("an agent publishes a page, which runs, but reaches nothing", async () => {
	const script = [
		"const say = (id, text) => { document.getElementById(id).textContent = text; };",
		"say('ran', 'the script ran');",
		"try { document.cookie; say('cookie', 'has cookies'); } catch { say('cookie', 'no cookies'); }",
		"try { parent.document; say('parent', 'reads the app'); } catch { say('parent', 'no app'); }",
		`fetch('${server.shell}/').then(() => say('net', 'has network'), () => say('net', 'no network'));`,
	].join(" ");
	const spots = ["ran", "cookie", "parent", "net"].map((id) => `<p id=${id}></p>`).join("");
	const link = await publish({
		title: "Findings",
		content_type: "text/html",
		content: `<h1>Findings</h1>${spots}<script>${script}</script>`,
	});
	const tab = await me.context.newPage();
	await tab.goto(link);
	await tab.getByRole("heading", { name: "Findings", level: 1 }).first().waitFor();
	const page = tab.frameLocator("iframe");
	for (const text of ["the script ran", "no cookies", "no app", "no network"]) await page.getByText(text).waitFor();
	if (process.env.SHOTS) await tab.screenshot({ path: `${process.env.SHOTS}/artifact.png` });
	await tab.getByRole("button", { name: "Back" }).click();
	await tab.getByText("Only you · updated").waitFor();
	await tab.close();
});

it("a page of Markdown reads well, is shared, and is deleted", async () => {
	const content = "# Plan\n\n- [one](https://example.com)\n- two\n\n| a | b |\n|---|---|\n| 1 | 2 |\n";
	const link = await publish({ title: "The plan", content_type: "text/markdown", content });
	const other = await newPerson(me.context.browser()!);
	await becomeMember(me, other, server, "Dave");
	await other.page.goto(link);
	await other.page.getByText("You can't open this artifact").waitFor();
	const tab = await me.context.newPage();
	await tab.goto(link);
	await tab.frameLocator("iframe").getByRole("cell", { name: "2" }).waitFor();
	if (process.env.SHOTS) await tab.screenshot({ path: `${process.env.SHOTS}/markdown.png` });
	await tab.getByRole("button", { name: "Share or delete" }).click();
	await tab.getByRole("menuitem", { name: "Everyone with an account here" }).click();
	await other.page.frameLocator("iframe").getByRole("heading", { name: "Plan" }).waitFor();
	expect(await other.page.getByRole("button", { name: "Share or delete" }).count()).toBe(0);
	// Public: for someone who never signed in here.
	await tab.getByRole("button", { name: "Share or delete" }).click();
	await tab.getByRole("menuitem", { name: "Anyone with the link" }).click();
	await tab.getByRole("button", { name: "Copy the public link" }).waitFor();
	const [, id = ""] = /artifact\/(\w+)/.exec(link) ?? [];
	const address = server.shell.replace("app.radius", `art--${id}.tun.radius`);
	const stranger = await (await me.context.browser()!.newContext()).newPage();
	await stranger.goto(address);
	await stranger.getByRole("cell", { name: "2" }).waitFor();
	expect(await stranger.title()).toBe("The plan");
	await tab.getByRole("button", { name: "Share or delete" }).click();
	await tab.getByRole("menuitem", { name: "Delete…" }).click();
	await tab.getByRole("dialog").getByRole("button", { name: "Delete" }).click();
	await other.page.getByText("You can't open this artifact").waitFor();
	expect((await stranger.goto(address))?.url()).toContain("/artifact/");
});

it("an agent's tools go on after a restart, and are those there are now", async () => {
	const asks = (what: string, answer: RegExp) =>
		ask(
			me,
			`code: const has = String(await api("mcp__radius")).includes("webSearch"); return "${what} " + has`,
			answer,
		);
	await asks("first", new RegExp(`Output:[\\s\\S]*first ${SEARXNG !== undefined}`));
	await server.stop();
	server.configure({ OPENRADIUS_SEARXNG: SEARXNG === undefined ? "http://127.0.0.1:9" : "" });
	await server.start();
	// The Pi asks by itself, without a call that fails first.
	await new Promise((resolve) => setTimeout(resolve, 15_000));
	expect(await toolSays("pi_servers_list")).toContain('"online"');
	await asks("then", new RegExp(`Output:[\\s\\S]*then ${SEARXNG === undefined}`));
});
