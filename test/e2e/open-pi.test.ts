// Milestone 1: a real Pi, signed in to a real server, used through the relay in a real browser. One story: each case
// goes on where the one before ended.

import type { FrameLocator } from "playwright";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ECHO, startModel } from "../support/model.ts";
import {
	becomeOwner,
	connectByCode,
	newPerson,
	openPi,
	type Person,
	PHONE,
	piFrame,
	startBrowser,
} from "../support/person.ts";
import { Cleanup, eventually, startPi, startServer, type TestPi, type TestServer } from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let pi: TestPi;
let me: Person;

beforeAll(async () => {
	server = await startServer(cleanup);
	me = await newPerson(await startBrowser(cleanup));
	pi = await startPi(cleanup, server, { models: await startModel(cleanup), asNew: true });
});

afterAll(cleanup.run);

/** Says `text` in the session on screen and waits for the model's whole answer. */
async function say(frame: FrameLocator, text: string): Promise<void> {
	const composer = frame.getByRole("textbox", { name: "Message" });
	await composer.click();
	await composer.pressSequentially(text);
	await composer.press("Enter");
	await frame.getByText(`${ECHO} ${text}`).waitFor({ timeout: 60_000 });
}

describe("a Pi in a browser", () => {
	it("belongs to an owner who signs in with a passkey", async () => {
		await becomeOwner(me, server, "Ann");
		await me.page.getByRole("button", { name: "Sign out" }).click();
		await me.page.getByRole("button", { name: "Sign in with a passkey" }).click();
		await me.page.getByRole("heading", { name: "Pis", exact: true }).waitFor();
	});

	it("signs in by device code and is listed online", async () => {
		await connectByCode(me, pi);
		await me.page.goto(server.shell);
		await me.page.getByText("Online").waitFor();
	});

	it("answers in a session, streamed through the relay", async () => {
		const frame = await openPi(me, server);
		await frame.getByText("Coding", { exact: true }).first().click();
		await say(frame, "hello from the desk");
		// The address follows the page, so a reload opens the same session.
		await eventually("the address names the session", async () => /\/pi\/.+\/w\//.test(me.page.url()));
		await me.page.reload();
		await (await piFrame(me.page)).getByText(`${ECHO} hello from the desk`).waitFor();
	});

	it("goes on by itself after this server was killed and started again", async () => {
		await server.stop("SIGKILL");
		await server.start();
		await say(await piFrame(me.page), "still there after the server");
	});

	it("goes on by itself after the Pi was started again", async () => {
		await pi.stop();
		await pi.start();
		await say(await piFrame(me.page), "still there after the Pi");
	});

	it("says when the Pi is offline, and opens it when it is back", async () => {
		await pi.stop();
		await me.page.reload();
		await me.page.getByText("is offline").waitFor();
		await pi.start();
		await (await piFrame(me.page)).getByText(`${ECHO} still there after the Pi`).waitFor();
	});

	it("has the name its owner gives it in the Pi", async () => {
		const { settings } = (await pi.command("radius-status")) as { settings: string };
		const session = me.page.url();
		await me.page.goto(session.replace(/(\/pi\/[^/]+\/[^/]+).*/, `$1${settings}`));
		const frame = await piFrame(me.page);
		await frame.getByRole("textbox", { name: "Name" }).fill("Kitchen Pi");
		await frame.getByRole("button", { name: "Save" }).click();
		await me.page.goto(server.shell);
		await me.page.getByText("Kitchen Pi").waitFor();
		await me.page.goto(session);
	});

	it("works on a phone-sized screen", async () => {
		await me.page.setViewportSize(PHONE);
		await me.page.reload();
		await say(await piFrame(me.page), "hello from the phone");
	});

	it("is out of reach once its owner signs out", async () => {
		const frame = me.page.frames().find((one) => one.url().includes(".tun."))!;
		const address = new URL(frame.url()).origin;
		const response = () => me.context.request.get(address, { maxRedirects: 0, headers: { accept: "text/html" } });
		expect((await response()).status()).toBe(200);
		await me.page.goto(server.shell);
		await me.page.getByRole("button", { name: "Sign out" }).click();
		await me.page.getByRole("button", { name: "Sign in with a passkey" }).waitFor();
		const refused = await response();
		expect(refused.status()).toBe(302);
		expect(refused.headers().location).toContain("/pi/forward?");
	});

	it("is signed out and gone from the list once it is removed", async () => {
		await me.page.setViewportSize({ width: 1280, height: 800 });
		await me.page.getByRole("button", { name: "Sign in with a passkey" }).click();
		const row = me.page.getByRole("listitem").filter({ has: me.page.locator("a[href^='/pi/']") });
		await row.getByRole("button", { name: /^Remove/ }).click();
		await me.page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
		await me.page.getByText("No Pi is connected yet").waitFor();
		// It learns so from its next request: Pi Roam asks for a new sign-in only once its old token has run out.
		await eventually("the Pi is refused", () =>
			pi.command("radius-pis").then(
				() => false,
				(error: Error) => error.message.includes("401"),
			),
		);
	});
});
