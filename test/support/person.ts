// A person with a browser: a passkey that answers by itself, and what they do in the web app.

import { type Browser, type BrowserContext, type CDPSession, chromium, type FrameLocator, type Page } from "playwright";
import { type Cleanup, eventually, type TestPi, type TestServer } from "./processes.ts";

export const DESKTOP = { width: 1280, height: 800 };
export const PHONE = { width: 390, height: 844 };

export async function startBrowser(cleanup: Cleanup): Promise<Browser> {
	// Names under example.com are this machine, with a certificate of the test's own (`proxy.ts`).
	const args = ["--host-resolver-rules=MAP *.example.com 127.0.0.1", "--ignore-certificate-errors"];
	const browser = await chromium.launch({ args });
	cleanup.add(() => browser.close());
	return browser;
}

export type Person = { readonly context: BrowserContext; readonly page: Page; readonly devtools: CDPSession };

/** A browser of its own (cookies, storage) with a passkey device. */
export async function newPerson(browser: Browser, viewport = DESKTOP): Promise<Person> {
	const context = await browser.newContext({ viewport });
	const page = await context.newPage();
	const devtools = await context.newCDPSession(page);
	await devtools.send("WebAuthn.enable");
	await devtools.send("WebAuthn.addVirtualAuthenticator", {
		options: {
			protocol: "ctap2",
			transport: "internal",
			hasResidentKey: true,
			hasUserVerification: true,
			isUserVerified: true,
			automaticPresenceSimulation: true,
		},
	});
	return { context, page, devtools };
}

/** Makes the owner's account by the server's first link, with a passkey. */
export async function becomeOwner({ page }: Person, server: TestServer, name: string): Promise<void> {
	await page.goto(await server.link());
	await page.getByLabel("Your name").fill(name);
	await page.getByRole("button", { name: "Continue" }).click();
	await page.getByRole("button", { name: "Add a passkey" }).click();
	await page.getByRole("heading", { name: "Pis", exact: true }).waitFor();
}

type Status = { readonly status: string; readonly code?: string; readonly uri?: string; readonly url?: string };

/** Has the server's `owner` make an account for `person`. */
export async function becomeMember(owner: Person, person: Person, server: TestServer, name: string): Promise<void> {
	const tab = await owner.context.newPage();
	await owner.context.grantPermissions(["clipboard-read", "clipboard-write"]);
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

/** Waits until `pi` says it is signed in. */
export function signedIn(pi: TestPi): Promise<Status> {
	return eventually("the Pi is signed in", async () => {
		const status = (await pi.command("radius-status")) as Status;
		return status.status === "signedIn" && status;
	});
}

/** Signs `pi` in to this person's account by device code. */
export async function connectByCode(person: Person, pi: TestPi): Promise<void> {
	const { code = "", uri = "" } = (await pi.command("radius-login")) as Status;
	await approveCode(person, uri, code);
	await signedIn(pi);
}

/** Lets in the Pi that shows `code`, at the address `uri` it says. */
export async function approveCode({ page }: Person, uri: string, code: string): Promise<void> {
	await page.goto(uri);
	await page.getByLabel("Code").fill(code.toLowerCase());
	await page.getByRole("button", { name: "Continue" }).click();
	await page.getByRole("button", { name: "Connect" }).click();
	await page.getByRole("heading", { name: "Connected" }).waitFor();
}

/** Opens the person's one Pi from the list; its page's frame. */
export async function openPi({ page }: Person, server: TestServer) {
	await page.goto(server.shell);
	const pi = page.locator("a[href^='/pi/']");
	await pi.getByText("Online").waitFor();
	await pi.click();
	return piFrame(page);
}

/** The Pi's page once it is on screen. */
export async function piFrame(page: Page) {
	await page.locator("[data-state=shown] iframe").waitFor({ timeout: 60_000 });
	return page.frameLocator("iframe");
}

/** Says `text` in the session on screen, and waits for `answer` in what the page says then; what it matched. */
export async function ask({ page }: Pick<Person, "page">, text: string, answer: string | RegExp): Promise<string[]> {
	return sayOn(await piFrame(page), text, answer);
}

/** `ask` on the Pi's page itself: a tab's own, or in the shell's frame. */
export async function sayOn(frame: Page | FrameLocator, text: string, answer: string | RegExp): Promise<string[]> {
	const composer = frame.getByRole("textbox", { name: "Message" });
	await composer.click();
	await composer.pressSequentially(text);
	await composer.press("Enter");
	return eventually(`the answer ${answer}`, async () => {
		const said = await frame.locator("body").innerText();
		return typeof answer === "string" ? said.includes(answer) && [answer] : (answer.exec(said) ?? undefined);
	});
}

/** Has the new session on screen work on machine `name`, in its home. */
export async function workOn(frame: FrameLocator, name: string): Promise<void> {
	await frame.getByText("without a project").first().click();
	await frame.getByText("Choose a folder…").click();
	await frame.getByText(name).first().click();
	await frame.getByText(`Folder on ${name}`).waitFor();
	await frame.getByText("Home", { exact: true }).last().click();
}
