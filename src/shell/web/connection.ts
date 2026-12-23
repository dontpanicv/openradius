// The page's link to the server: one Chord host in the browser, connected again whenever the connection drops.

import { createHost, webSocketLink } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { Caller } from "../../platform/chord.ts";
import { renew } from "../../platform/web/routes.ts";

const RETRY_MIN_MS = 250;
const RETRY_MAX_MS = 5_000;

export type Connection = {
	readonly host: Awaited<ReturnType<typeof makeHost>>;
};

async function makeHost() {
	const host = createHost<Caller>({ onError: (error) => console.error("chord:", error) });
	await host.load([], BACKGROUND_CONTEXT);
	return host;
}

/** Whether the server's web app is another than this one: a build names its script after what is in it. */
async function isOutdated(): Promise<boolean> {
	const script = document.querySelector<HTMLScriptElement>("script[type=module]");
	const answer = await fetch("/", { cache: "no-store" });
	return answer.ok && script !== null && !(await answer.text()).includes(new URL(script.src).pathname);
}

/** Connects, and stays connected. `refused` is asked after a connection that never opened: `true` stops trying. */
export async function connect(refused: () => Promise<boolean>): Promise<Connection> {
	const host = await makeHost();
	let wait = RETRY_MIN_MS;
	let connected = false;
	const dial = () => {
		const socket = new WebSocket(`${location.origin.replace(/^http/, "ws")}/chord`);
		let opened = false;
		socket.addEventListener("open", () => {
			opened = true;
			wait = RETRY_MIN_MS;
			// The server may have been updated while the connection was gone.
			if (connected) void isOutdated().then((yes) => (yes ? renew() : undefined), console.error);
			connected = true;
		});
		socket.addEventListener("close", async () => {
			if (!opened && (await refused())) return;
			setTimeout(dial, wait);
			wait = Math.min(wait * 2, RETRY_MAX_MS);
		});
		host.connect(webSocketLink(socket), { principal: { kind: "server" } }, BACKGROUND_CONTEXT);
	};
	dial();
	return { host };
}
