// Milestones 5 and 6: people a Pi's owner lets in, by an invite link without an account and with one, and what is left
// to them once they are let go.

import type { Browser, Page } from "playwright";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { ECHO, startModel } from "../support/model.ts";
import {
	ask,
	becomeOwner,
	connectByCode,
	newPerson,
	openPi,
	type Person,
	piFrame,
	sayOn,
	startBrowser,
} from "../support/person.ts";
import { Cleanup, startPi, startServer, type TestServer } from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let browser: Browser;
let ann: Person;
let bob: Person;
let carol: Person;
let dave: Person;
/** The invite link to Ann's session. */
let link: string;

beforeAll(async () => {
	server = await startServer(cleanup);
	browser = await startBrowser(cleanup);
	ann = await newPerson(browser);
	bob = await newPerson(browser);
	carol = await newPerson(browser);
	dave = await newPerson(browser);
	await becomeOwner(ann, server, "Ann");
	// Before the Pi signs in: it reads who has an account here then, and once a minute.
	await addMember(dave, "Dave");
	await connectByCode(ann, await startPi(cleanup, server, { models: await startModel(cleanup) }));
	const frame = await openPi(ann, server);
	await frame.getByText("Coding", { exact: true }).first().click();
	await ask(ann, "hello from Ann", `${ECHO} hello from Ann`);
});

afterAll(cleanup.run);

afterEach(async ({ task }) => {
	if (task.result?.state !== "fail" || process.env.SHOTS === undefined) return;
	for (const [name, { page }] of Object.entries({ ann, bob, carol, dave })) {
		await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` });
	}
});

/** Takes `page` from the Pi's invite page into the session. */
async function join(page: Page, name: string): Promise<void> {
	await page.getByRole("textbox").fill(name);
	await page.getByRole("button", { name: "Join" }).click();
}

/** How long the Pi has to tell this server who may come in now. */
const PATIENT = { timeout: 30_000 };

async function shownAfterReload(page: Page): Promise<string> {
	await page.reload();
	return page.locator("body").innerText();
}

/** Has Ann, the server's owner, make an account for `person`. */
async function addMember(person: Person, name: string): Promise<void> {
	const tab = await ann.context.newPage();
	await ann.context.grantPermissions(["clipboard-read", "clipboard-write"]);
	await tab.goto(server.shell);
	await tab.getByRole("button", { name: "Add a person" }).click();
	await tab.getByRole("button", { name: "Copy link for a new person" }).click();
	await person.page.goto(await tab.evaluate(() => navigator.clipboard.readText()));
	await person.page.getByLabel("Your name").fill(name);
	await person.page.getByRole("button", { name: "Continue" }).click();
	await person.page.getByRole("button", { name: "Add a passkey" }).click();
	await person.page.getByText("No Pi is connected yet").waitFor();
	await tab.getByRole("listitem").filter({ hasText: name }).waitFor();
	await tab.close();
}

/** Opens who has access to the session on screen. */
const SHARE = /^Invite people to this session|Shared with/;

/** Has Ann make an invite link to the session on her screen. */
async function makeLink(): Promise<string> {
	const frame = await piFrame(ann.page);
	await frame.getByRole("button", { name: SHARE }).click();
	await frame.getByRole("button", { name: "Create link" }).click();
	await frame.getByRole("button", { name: "Create link" }).last().click();
	await frame.getByText("The invite link", { exact: true }).waitFor();
	const values = await frame
		.locator("input")
		.evaluateAll((inputs) => inputs.map((input) => (input as HTMLInputElement).value));
	const made = values.find((value) => value.includes("/j/")) ?? "";
	expect(made).toMatch(new RegExp(`^${server.shell}/j/[0-9a-f]{16}/.+\\..+$`));
	for (const _sheet of ["the link", "who has access"])
		await frame.getByRole("button", { name: "Close" }).last().click();
	return made;
}

describe("someone with an invite link and no account", () => {
	it("gets it from the Pi's owner", async () => {
		link = await makeLink();
	});

	it("comes in with a name, and works with the others", async () => {
		await bob.page.goto(link);
		await bob.page.getByRole("heading", { name: /^Ann invites you to / }).waitFor();
		await bob.page.getByRole("button", { name: "Continue", exact: true }).click();
		await join(bob.page, "Bob");
		await bob.page.getByText(`${ECHO} hello from Ann`).waitFor();
		// Between people, a message is for them: the agent answers only when it is asked.
		await sayOn(bob.page, "hello from Bob", "hello from Bob");
		await (await piFrame(ann.page)).getByText("hello from Bob").first().waitFor();
	});

	it("comes back later, also after this server was started again", async () => {
		await server.stop("SIGKILL");
		await server.start();
		const { url } = { url: bob.page.url() };
		await bob.page.goto("about:blank");
		await bob.page.goto(url);
		await bob.page.getByText("hello from Bob").first().waitFor();
	});

	it("is told so, and let in nowhere, once the owner takes the link back", async () => {
		const frame = await piFrame(ann.page);
		await frame.getByRole("button", { name: /Shared with/ }).click();
		await frame.getByRole("button", { name: /^Revoke/ }).click();
		const people = frame.getByRole("checkbox", { name: /Also revoke access/ });
		if (!(await people.isChecked())) await people.click();
		await frame.getByRole("button", { name: "Revoke", exact: true }).click();
		await expect.poll(() => shownAfterReload(bob.page), PATIENT).toContain("Your access to this Pi has ended. Ask Ann");
		await bob.page.goto(link);
		await bob.page.getByRole("button", { name: "Continue", exact: true }).click();
		await expect.poll(() => bob.page.locator("body").innerText(), PATIENT).toMatch(/isn't a valid invite link/);
		await frame.getByRole("button", { name: "Close" }).last().click();
	});
});

describe("someone with an account here", () => {
	it("is added by this server's owner", async () => {
		await addMember(carol, "Carol");
		// The people of the server are its owner's to see and change.
		expect(await carol.page.getByRole("heading", { name: "People", exact: true }).count()).toBe(0);
	});

	it("gets a Pi by the role its owner gives them there", async () => {
		const frame = await piFrame(ann.page);
		await frame.getByRole("button", { name: SHARE }).click();
		await frame.getByRole("button", { name: "Add access" }).click();
		await frame.getByText("Dave", { exact: true }).first().click();
		await frame.getByRole("button", { name: "Grant access" }).click();
		await dave.page.goto(server.shell);
		await dave.page.getByText("shared by Ann").waitFor();
		await (await openPi(dave, server)).getByText("Dave").first().waitFor();
		while ((await frame.getByRole("button", { name: "Close" }).count()) > 0) {
			await frame.getByRole("button", { name: "Close" }).last().click();
		}
	});

	it("joins by a link as themselves, and finds the Pi in their list from then on", async () => {
		link = await makeLink();
		await carol.page.goto(link);
		await carol.page.getByRole("button", { name: "Continue as Carol" }).click();
		// Pi Roam reads the list of this server's people once a minute: it has not heard of Carol yet, and asks.
		await join(carol.page, "Carol");
		await (await piFrame(carol.page)).getByText(`${ECHO} hello from Ann`).waitFor();
		await carol.page.goto(server.shell);
		await carol.page.getByText("Online · shared by Ann").waitFor();
		await (await openPi(carol, server)).getByText("Carol").first().waitFor();
	});

	it("loses the Pi, and what of it is open, once its owner takes their role", async () => {
		const frame = await piFrame(ann.page);
		await frame.getByRole("button", { name: /Shared with/ }).click();
		await frame.getByRole("button", { name: /^Revoke/ }).click();
		const people = frame.getByRole("checkbox", { name: /Also revoke access/ });
		if (!(await people.isChecked())) await people.click();
		await frame.getByRole("button", { name: "Revoke", exact: true }).click();
		await carol.page.goto(server.shell);
		await carol.page.getByText("No Pi is connected yet").waitFor();
	});

	it("is signed out once their account is removed", async () => {
		const tab = await ann.context.newPage();
		await tab.goto(server.shell);
		await tab.getByRole("button", { name: "Remove Carol" }).click();
		await tab.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
		await carol.page.getByRole("button", { name: "Sign in with a passkey" }).waitFor();
	});
});
