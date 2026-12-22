// Safari's engine, as on an iPhone. It has no passkey a test could use, so it signs in by a one-time link: how a
// person adds their phone. On real names over https: WebKit takes no two localhost names for the same site.

import { devices, webkit } from "playwright";
import { afterAll, beforeAll, describe, it } from "vitest";
import { ECHO, startModel } from "../support/model.ts";
import { becomeOwner, connectByCode, newPerson, piFrame, startBrowser } from "../support/person.ts";
import { Cleanup, startPi, type TestServer } from "../support/processes.ts";
import { startNameProxy, startServerOnNames } from "../support/proxy.ts";

const cleanup = new Cleanup();
let server: TestServer;

beforeAll(async () => {
	const { server: started, env } = await startServerOnNames(cleanup);
	server = started;
	const owner = await newPerson(await startBrowser(cleanup));
	await becomeOwner(owner, server, "Ann");
	await connectByCode(owner, await startPi(cleanup, server, { env, models: await startModel(cleanup) }));
});

afterAll(cleanup.run);

describe("on an iPhone", () => {
	it("a session answers through the relay", async () => {
		const browser = await webkit.launch({ proxy: { server: await startNameProxy(cleanup) } });
		cleanup.add(() => browser.close());
		const page = await (await browser.newContext({ ...devices["iPhone 15"], ignoreHTTPSErrors: true })).newPage();
		await page.goto(await server.link());
		await page.getByRole("button", { name: "Continue" }).tap();
		await page.getByRole("button", { name: "Not now" }).tap();
		await page.locator("a[href^='/pi/']").tap();
		const frame = await piFrame(page);
		await frame.getByText("Coding", { exact: true }).first().tap();
		const composer = frame.getByRole("textbox", { name: "Message" });
		await composer.tap();
		await composer.pressSequentially("hello from the pocket");
		await frame.getByRole("button", { name: "Send" }).tap();
		await frame.getByText(`${ECHO} hello from the pocket`).waitFor();
		if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT });
	});
});
