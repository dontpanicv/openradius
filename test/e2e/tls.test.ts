// The server as it is deployed: on names of its own, over https, behind a proxy. Its cookies are `__Host-` ones only
// here.

import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { send } from "../support/http.ts";
import { becomeOwner, connectByCode, newPerson, openPi, type Person, startBrowser } from "../support/person.ts";
import { Cleanup, startPi, type TestPi, type TestServer } from "../support/processes.ts";
import { startServerOnNames } from "../support/proxy.ts";

const cleanup = new Cleanup();
let server: TestServer;
let pi: TestPi;
let me: Person;

beforeAll(async () => {
	const { server: started, env } = await startServerOnNames(cleanup);
	server = started;
	me = await newPerson(await startBrowser(cleanup));
	pi = await startPi(cleanup, server, { env });
});

afterAll(cleanup.run);

describe("behind a TLS proxy", () => {
	it("a Pi signs in and opens", async () => {
		await becomeOwner(me, server, "Ann");
		await connectByCode(me, pi);
		const frame = await openPi(me, server);
		await frame.getByText("Coding", { exact: true }).first().waitFor();
	});

	it("keeps every cookie to the one host it is for", async () => {
		const cookies = await me.context.cookies();
		expect(cookies.map(({ name }) => name)).toContain("__Host-openradius.session");
		expect(cookies.map(({ name }) => name)).toContain("__Host-openradius.view");
		for (const { name, secure, httpOnly, sameSite, domain } of cookies) {
			expect(name).toMatch(/^__Host-/);
			expect({ secure, httpOnly, sameSite }).toEqual({ secure: true, httpOnly: true, sameSite: "Lax" });
			expect(domain.startsWith(".")).toBe(false);
		}
	});

	it("has browsers come by https alone from then on", async () => {
		const [shell, page] = await Promise.all([
			send(server, server.shell),
			send(server, server.shell.replace("app.", `${"a".repeat(32)}.tun.`)),
		]);
		for (const { headers } of [shell, page]) expect(headers["strict-transport-security"]).toBe("max-age=31536000");
	});
});
