// Milestone 3: real machine agents (pi-env), and a real Pi whose sessions work on them through the relay.

import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ECHO, startModel } from "../support/model.ts";
import {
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
	startMachine,
	startPi,
	startServer,
	type TestMachine,
	type TestServer,
} from "../support/processes.ts";

const cleanup = new Cleanup();
let server: TestServer;
let me: Person;
let workshop: TestMachine;

beforeAll(async () => {
	server = await startServer(cleanup);
	me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
});

afterAll(cleanup.run);

const row = (name: string) => me.page.getByRole("listitem").filter({ hasText: name });

/** Has the model run `command` in the session on screen and say `answer`. */
async function run(command: string, answer: string): Promise<void> {
	const frame = await piFrame(me.page);
	const composer = frame.getByRole("textbox", { name: "Message" });
	await composer.click();
	await composer.pressSequentially(`run: ${command}`);
	await composer.press("Enter");
	await frame.getByText(`${ECHO} ${answer}`).waitFor({ timeout: 60_000 });
}

describe("a machine", () => {
	it("connects with the command its owner copies, whose code works once", async () => {
		await me.page.getByRole("button", { name: "Add a machine" }).click();
		const command = await me.page.getByText("PI_ENV_CODE=").innerText();
		expect(command).toContain(`--machine --gateway ${server.gateway}`);
		const code = /PI_ENV_CODE=(\w+)/.exec(command)![1]!;
		workshop = await startMachine(cleanup, server, "Workshop", { code });
		await row("Workshop").getByText("Online").waitFor();
		await expect(startMachine(cleanup, server, "Again", { code })).rejects.toThrow("invalid_grant");
	});

	it("runs the commands of a session's agent", async () => {
		writeFileSync(join(workshop.home, "note.txt"), "written on the workshop machine");
		await connectByCode(me, await startPi(cleanup, server, { models: await startModel(cleanup) }));
		const frame = await openPi(me, server);
		await frame.getByText("Coding", { exact: true }).first().click();
		await frame.getByText("without a project").first().click();
		await frame.getByText("Choose a folder…").click();
		await frame.getByText("Workshop").first().click();
		await frame.getByText("Folder on Workshop").waitFor();
		await frame.getByText("Home", { exact: true }).last().click();
		await run("cat note.txt", "written on the workshop machine");
	});

	it("goes on after this server, and after the machine itself, were started again", async () => {
		await server.stop("SIGKILL");
		await server.start();
		await run("echo after the server $((1+1))", "after the server 2");
		await workshop.stop();
		workshop.start();
		await run("echo after the machine $((1+2))", "after the machine 3");
	});

	it("connects without a code, once its owner approves it", async () => {
		const approve = async (code: string) => {
			await me.page.goto(`${server.shell}/device`);
			await me.page.getByLabel("Code").fill(code);
			await me.page.getByRole("button", { name: "Continue" }).click();
			await me.page.getByRole("heading", { name: "Connect this machine?" }).waitFor();
			await me.page.getByRole("button", { name: "Connect" }).click();
		};
		const attic = await startMachine(cleanup, server, "Attic", { approve });
		await me.page.goto(server.shell);
		await row("Attic").getByText("Online").waitFor();
		// The agent takes itself off the list as it goes.
		await attic.stop();
		expect(JSON.parse(await attic.piEnv("uninstall"))).toMatchObject({ unregistered: true });
		await row("Attic").waitFor({ state: "detached" });
	});

	it("is signed out once it is removed", async () => {
		await row("Workshop").getByRole("button", { name: "Remove Workshop" }).click();
		await me.page.getByRole("dialog").getByRole("button", { name: "Remove" }).click();
		await row("Workshop").waitFor({ state: "detached" });
		await eventually("the agent says so", async () => {
			const { relay } = JSON.parse(await workshop.piEnv("status")) as { relay: { relay: string } | null };
			return relay?.relay === "revoked";
		});
	});
});
