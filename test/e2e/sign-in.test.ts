// How a real Pi signs in, and stays signed in.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { bodyOf, send } from "../support/http.ts";
import { becomeOwner, newPerson, type Person, signedIn, startBrowser } from "../support/person.ts";
import { Cleanup, eventually, startPi, startServer, type TestPi, type TestServer } from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let pi: TestPi;
let me: Person;

beforeAll(async () => {
	// A Pi takes a token as expired a minute early: this one after three seconds.
	server = await startServer(cleanup, { OPENRADIUS_TEST_ACCESS_SECONDS: "63" });
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
	pi = await startPi(cleanup, server);
});

afterAll(cleanup.run);

type Pis = { readonly kind: string; readonly pis: readonly { readonly server: string; readonly status: string }[] };

describe("a Pi's sign-in", () => {
	it("works by browser, back at the Pi's own page", async () => {
		const { url = "" } = (await pi.command("radius-login", { way: "browser" })) as { url?: string };
		expect(new URL(url).origin).toBe(server.shell);
		await me.page.goto(url);
		await me.page.getByRole("button", { name: "Connect" }).click();
		await me.page.waitForURL(`http://127.0.0.1:${pi.port}/**`);
		expect(await signedIn(pi)).toMatchObject({ gateway: server.gateway, user: "Ann" });
	});

	it("refreshes its tokens for as long as it runs", async () => {
		for (let round = 0; round < 3; round++) {
			await new Promise((resolve) => setTimeout(resolve, 3_500));
			const listed = (await pi.command("radius-pis")) as Pis;
			expect(listed).toMatchObject({ kind: "pis", pis: [{ status: "online" }] });
		}
	});

	it("survives a restart of the Pi", async () => {
		await pi.stop();
		await pi.start();
		await eventually("the Pi is online again", async () => {
			const { pis } = (await pi.command("radius-pis")) as Pis;
			return pis[0]?.status === "online";
		});
	});

	it("lets the desktop app open the Pi, as the app asks", async () => {
		const { pis } = (await pi.command("radius-pis")) as Pis;
		const { url } = (await pi.command("radius-open", { server: pis[0]?.server, path: "/" })) as { url: string };
		const address = new URL(url);
		address.searchParams.delete("path");
		const ask = (path: string, headers: Record<string, string>, method = "GET") =>
			send(server, address.origin, { path, headers, method });
		const tab = { "sec-fetch-mode": "navigate", "sec-fetch-dest": "document", "sec-fetch-site": "none" };
		const exchanged = await ask(address.pathname + address.search, tab);
		expect(exchanged.statusCode).toBe(204);
		const cookie = String(exchanged.headers["set-cookie"]).split(";")[0]!;
		const signedInAs = await ask("/_pi-roam/sign-in/radius/", { cookie, origin: address.origin }, "POST");
		const { token } = JSON.parse(String(await bodyOf(signedInAs))) as { token: string };
		const check = await ask("/_pi-roam/signed-in", { cookie, authorization: `Bearer ${token}` });
		expect(check.statusCode).toBe(200);
	});

	it("ends when the Pi signs out", async () => {
		await pi.command("radius-logout");
		expect(await pi.command("radius-status")).toMatchObject({ status: "signedOut" });
	});
});
