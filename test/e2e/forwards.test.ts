// Milestone 4: a real agent forwards a dev server, from the Pi's own computer and from a machine; a browser opens it.

import type { Browser } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { startDevServer } from "../support/dev-server.ts";
import { startModel } from "../support/model.ts";
import {
	ask,
	becomeOwner,
	connectByCode,
	newPerson,
	openPi,
	type Person,
	startBrowser,
	workOn,
} from "../support/person.ts";
import { Cleanup, eventually, startMachine, startPi, startServer, type TestServer } from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let browser: Browser;
let me: Person;
let port: number;

beforeAll(async () => {
	port = await startDevServer(cleanup);
	server = await startServer(cleanup);
	browser = await startBrowser(cleanup);
	me = await newPerson(browser);
	await becomeOwner(me, server, "Ann");
	await me.page.getByRole("button", { name: "Add a machine" }).click();
	const code = /PI_ENV_CODE=(\w+)/.exec(await me.page.getByText("PI_ENV_CODE=").innerText())![1]!;
	await startMachine(cleanup, server, "Workshop", { code });
	await connectByCode(me, await startPi(cleanup, server, { models: await startModel(cleanup) }));
});

afterAll(cleanup.run);

type Forward = { readonly url: string; readonly publicUrl: string | null };

let asked = 0;

/** Has the agent of the session on screen open the forward; its addresses. */
async function forward(open: boolean): Promise<Forward> {
	const done = `done ${++asked}`;
	const call = `const f = await tools.pi__ports__forwards__open({ port: ${port}, name: "Shop", public: ${open} });`;
	// The answer is drawn as it streams: it is whole once its end is there.
	const [, url = "", publicUrl] = await ask(
		me,
		`code: ${call} return ["url", f.url, "public", f.publicUrl, "${done}"].join(" ");`,
		new RegExp(`Output:\\s+url (\\S+) public (\\S*) ?${done}`),
	);
	return { url, publicUrl: publicUrl || null };
}

/** Opens `url` in a tab of `person`; what the dev server's page came to. */
async function look(person: Person, url: string) {
	const page = await person.context.newPage();
	await page.goto(url);
	await page.getByText("live: hello").waitFor();
	const seen = await page.locator("#seen").innerText();
	await page.close();
	return seen;
}

/** The one line `url` answers someone without a view of anything. */
async function refusal(url: string): Promise<string> {
	const stranger = await newPerson(browser);
	await stranger.page.goto(url);
	const text = await stranger.page.locator("body").innerText();
	await stranger.context.close();
	return text;
}

describe.each([["the Pi's own computer"], ["a machine"]])("a forward of %s", (where) => {
	let opened: Forward;

	beforeAll(async () => {
		const frame = await openPi(me, server);
		await frame.getByText("Coding", { exact: true }).first().click();
		await frame.getByText("New", { exact: true }).click();
		if (where === "a machine") await workOn(frame, "Workshop");
	});

	it("opens for its owner, live, with cookies of its own", async () => {
		opened = await forward(false);
		expect(opened.publicUrl).toBeNull();
		expect(await look(me, opened.url)).toBe("cookies: basket=7");
		const { host } = new URL(opened.url);
		const basket = (await me.context.cookies()).filter(({ name }) => name === "basket");
		// Its `Domain` would have sent it to every other forward, and to this server.
		expect(basket.map(({ domain }) => domain)).toContain(host.split(":")[0]);
		expect(basket.every(({ domain }) => !domain.startsWith("."))).toBe(true);
	});

	it("asks anyone else to sign in", async () => {
		expect(await refusal(opened.url)).toContain("Sign in with a passkey");
	});

	it("opens for anyone once it is public, at another address", async () => {
		const { url, publicUrl } = await forward(true);
		expect(url).toBe(opened.url);
		const stranger = await newPerson(browser);
		expect(await look(stranger, publicUrl!)).toBe("cookies: basket=7");
		await stranger.context.close();
		await forward(false);
		expect(await refusal(publicUrl!)).toContain("does not exist (any more)");
	});

	it("is gone once it is closed", async () => {
		const page = await me.context.newPage();
		await page.goto(opened.url);
		await page.getByText("live: hello").waitFor();
		await ask(
			me,
			`code: await tools.pi__ports__forwards__close({ port: ${port} }); return "closed now";`,
			/Output:\s+closed now/,
		);
		await eventually("the address stops working", async () => {
			await page.goto(opened.url);
			return (await page.locator("body").innerText()).includes("does not exist (any more)");
		});
		await page.close();
	});
});
