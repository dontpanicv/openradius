// The server's data lost, and brought back from a copy, as docs/SETUP.md says.

import { copyFileSync, mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { startModel } from "../support/model.ts";
import { ask, becomeOwner, connectByCode, newPerson, openPi, type Person, startBrowser } from "../support/person.ts";
import { Cleanup, startPi, startServer, type TestPi, type TestServer } from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let pi: TestPi;
let me: Person;

beforeAll(async () => {
	server = await startServer(cleanup);
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
	pi = await startPi(cleanup, server, { models: await startModel(cleanup) });
	await connectByCode(me, pi);
});

afterAll(cleanup.run);

it("a copy made while the server runs brings everyone back", async () => {
	const copy = join(server.data, "..", "copy.sqlite");
	await server.backup(copy);
	await expect(server.backup(copy)).rejects.toThrow();
	await server.stop("SIGKILL");
	rmSync(server.data, { recursive: true });
	mkdirSync(server.data);
	copyFileSync(copy, join(server.data, "openradius.sqlite"));
	await server.start();
	await me.page.goto(server.shell);
	await me.page.getByText("Online").waitFor();
	const frame = await openPi(me, server);
	await frame.getByText("Coding", { exact: true }).first().click();
	await ask(me, "hello", "You said: hello");
	// The passkey is the one from before, too.
	await me.context.clearCookies();
	await me.page.goto(server.shell);
	await me.page.getByRole("button", { name: "Sign in with a passkey" }).click();
	await me.page.getByText("Online").waitFor();
});
