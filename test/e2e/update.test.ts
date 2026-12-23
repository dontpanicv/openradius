// A web app that is open while the server is updated.

import { copyFileSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { afterAll, beforeAll, expect, it } from "vitest";
import { becomeOwner, newPerson, type Person, startBrowser } from "../support/person.ts";
import { Cleanup, startServer, type TestServer } from "../support/processes.ts";

const PAGE = "dist/web/index.html";

const cleanup = new Cleanup();
let server: TestServer;
let me: Person;

beforeAll(async () => {
	server = await startServer(cleanup);
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
});

afterAll(cleanup.run);

it("loads the new one by itself, and only then", async () => {
	let loads = 0;
	me.page.on("load", () => loads++);
	await server.stop();
	await server.start();
	await me.page.waitForTimeout(6_000);
	expect(loads).toBe(0);
	const built = readFileSync(PAGE, "utf8");
	cleanup.add(() => writeFileSync(PAGE, built));
	await server.stop();
	// The same app under another name, as a build of other sources has.
	const [, name = ""] = /src="\/assets\/(main-[^"]+\.js)"/.exec(built) ?? [];
	copyFileSync(`dist/web/assets/${name}`, "dist/web/assets/main-another.js");
	cleanup.add(() => rmSync("dist/web/assets/main-another.js"));
	writeFileSync(PAGE, built.replace(name, "main-another.js"));
	await server.start();
	await expect.poll(() => loads, { timeout: 20_000 }).toBe(1);
	await me.page.getByRole("heading", { name: "Pis", exact: true }).waitFor();
	await me.page.waitForTimeout(3_000);
	expect(loads).toBe(1);
});
