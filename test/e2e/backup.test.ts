// A Pi's backup here, and a new Pi made from it once the first one is lost.

import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { gunzipSync } from "node:zlib";
import { afterAll, beforeAll, expect, it } from "vitest";
import { ECHO, startModel } from "../support/model.ts";
import {
	approveCode,
	ask,
	becomeOwner,
	connectByCode,
	newPerson,
	openPi,
	type Person,
	piFrame,
	startBrowser,
} from "../support/person.ts";
import {
	Cleanup,
	eventually,
	restorePi,
	startPi,
	startServer,
	type TestPi,
	type TestServer,
} from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let pi: TestPi;
let me: Person;
let models: object;
/** The address of the session that is backed up. */
let session: string;

beforeAll(async () => {
	server = await startServer(cleanup);
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
	const database = new DatabaseSync(join(server.data, "openradius.sqlite"), { readOnly: true });
	const { organization } = database.prepare("SELECT organization FROM installation").get() as { organization: string };
	database.close();
	models = await startModel(cleanup);
	pi = await startPi(cleanup, server, { models, backUpTo: organization });
	await connectByCode(me, pi);
});

afterAll(cleanup.run);

/** The names of the files backed up. */
const kept = () => readdirSync(join(server.data, "backups"), { recursive: true }).map(String);

it("a Pi backs up its sessions and its own data as they change", async () => {
	const frame = await openPi(me, server);
	await frame.getByText("Coding", { exact: true }).first().click();
	await ask(me, "before the fire", `${ECHO} before the fire`);
	await eventually("a session is there", async () =>
		kept().some((name) => /^[^/]+\/(?!server-)[^/]+\/head\.json$/.test(name)),
	);
	await eventually("the Pi's own data is there", async () =>
		kept().some((name) => /\/server-[^/]+\/head\.json$/.test(name)),
	);
	await eventually("the address names the session", async () => /\/pi\/.+\/w\//.test(me.page.url()));
	session = me.page.url();
	// What is said last comes along, too.
	const slots = () => kept().filter((name) => name.includes("/slots/")).length;
	const before = slots();
	await ask(me, "and one more", `${ECHO} and one more`);
	await eventually("more came", async () => slots() > before);
	await me.page.goto(server.shell);
	await me.page.getByText(/last one just now/).waitFor();
});

it("a new Pi made from the backup has them", async () => {
	// What was said last is up within seconds.
	await new Promise((resolve) => setTimeout(resolve, 5_000));
	// docs/SECURITY.md says it: what people wrote lies here readable, so the server's disk must be kept safe.
	const batches = kept().filter((name) => name.endsWith(".batch") && !name.includes("server-"));
	const texts = batches.map((name) => String(gunzipSync(readFileSync(join(server.data, "backups", name)))));
	expect(texts.join("")).toContain("before the fire");
	await pi.stop("SIGKILL");
	await restorePi(cleanup, server, models, (address, code) => approveCode(me, address, code));
	// It is the same Pi to this server and to the person: also the session's address stays.
	await me.page.goto(server.shell);
	await me.page.getByText("Online").waitFor();
	await me.page.goto(session);
	await (await piFrame(me.page)).getByText(`${ECHO} and one more`).waitFor();
	await ask(me, "after the fire", `${ECHO} after the fire`);
});
