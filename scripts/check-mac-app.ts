// Runs the Pi Roam Mac app's own code against this server: its listing, its window and web view, its view cookie.
// Needs a Mac with Xcode, and the upstream checkout in `reference/pi`. Nothing installed is used or changed.
//
// One line of the app's copy is changed: it takes http addresses of `127.0.0.1` and `localhost` only, while each Pi
// here is on a `*.localhost` name of its own.

import { spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { becomeOwner, connectByCode, newPerson, startBrowser } from "../test/support/person.ts";
import { Cleanup, startPi, startServer } from "../test/support/processes.ts";

type Listing = {
	readonly organization: { readonly id: string };
	readonly pis: readonly { readonly server: string }[];
};

const cleanup = new Cleanup();
try {
	const folder = mkdtempSync(join(tmpdir(), "openradius-mac-"));
	cleanup.add(() => rmSync(folder, { recursive: true, force: true }));
	cpSync("reference/pi/apps/roam-mac/PiKit", folder, { recursive: true });
	cpSync("test/mac/OpenRadiusTests.swift", join(folder, "Tests/OpenRadiusTests.swift"));
	const commands = join(folder, "Sources/Pi/RadiusCommands.swift");
	const [strict, loose] = ['["127.0.0.1", "localhost"].contains(host)', 'host.hasSuffix("localhost")'];
	const source = readFileSync(commands, "utf8");
	if (!source.includes(strict)) throw new Error("the app's address check changed: read it again");
	writeFileSync(commands, source.replace(strict, loose));

	const server = await startServer(cleanup);
	const me = await newPerson(await startBrowser(cleanup));
	await becomeOwner(me, server, "Ann");
	const [local, other] = [await startPi(cleanup, server), await startPi(cleanup, server)];
	await connectByCode(me, local);
	await connectByCode(me, other);
	const { server: id } = (await other.command("radius-status")) as { server: string };
	const { organization } = (await local.command("radius-pis")) as Listing;
	const env = {
		...process.env,
		OPENRADIUS_DEFAULT_PI: local.folder,
		OPENRADIUS_GATEWAY: server.gateway,
		OPENRADIUS_ORGANIZATION: organization.id,
		OPENRADIUS_SERVER: id,
	};
	const { status } = spawnSync("swift", ["test", "--filter", "OpenRadiusTests"], {
		cwd: folder,
		env,
		stdio: "inherit",
	});
	process.exitCode = status ?? 1;
} finally {
	await cleanup.run();
}
