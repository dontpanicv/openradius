// `npm run try`: this server and a throwaway Pi on this computer, to click through by hand. Both keep everything in
// temporary folders and are gone when it ends (Ctrl+C). A Pi that already runs here is not touched.

import { startModel } from "../test/support/model.ts";
import { Cleanup, startPi, startServer } from "../test/support/processes.ts";

const cleanup = new Cleanup();
for (const signal of ["SIGINT", "SIGTERM"] as const) {
	process.once(signal, () => void cleanup.run().finally(() => process.exit()));
}

try {
	console.log("Starting the server and a throwaway Pi…");
	const server = await startServer(cleanup);
	const pi = await startPi(cleanup, server, { models: await startModel(cleanup), asNew: true });
	const { settings } = (await pi.command("radius-status")) as { readonly settings: string };
	console.log(`
Use Chrome: Safari can't open Pis on localhost names, only on real ones.

1. Make your account:   ${await server.link()}
2. Open the test Pi:    ${pi.ownerLink}
3. Connect it:          http://127.0.0.1:${pi.port}${settings}
   Press "Sign in to Radius", then "Connect" in the window that opens.
4. Open your list:      ${server.shell}
   The Pi is online. Open it: this is the Pi through the relay.

Its only model, Echo, repeats what you say. Press Ctrl+C here to end and delete everything.`);
} catch (error) {
	console.error(error);
	await cleanup.run();
	process.exitCode = 1;
}
