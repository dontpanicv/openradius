// A dev server as people have one: a page that says how often it was seen (a cookie), live over a WebSocket.

import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { WebSocketServer } from "ws";
import type { Cleanup } from "./processes.ts";

const PAGE = `<!doctype html><title>Shop</title><h1>Shop preview</h1><p id="live">waiting</p><p id="seen"></p><script>
	const socket = new WebSocket(location.origin.replace(/^http/, "ws") + "/hot", "vite-hmr");
	socket.onopen = () => socket.send("hello");
	socket.onmessage = ({ data }) => { document.getElementById("live").textContent = data; };
	fetch("/seen").then((r) => r.text()).then((text) => { document.getElementById("seen").textContent = text; });
</script>`;

/** Starts one; its port. */
export async function startDevServer(cleanup: Cleanup): Promise<number> {
	const server = createServer((request, response) => {
		if (request.url === "/seen") return void response.end(`cookies: ${request.headers.cookie ?? "none"}`);
		const domain = String(request.headers["x-forwarded-host"] ?? "").replace(/^[^.]*\.|:\d+$/g, "");
		response.setHeader("content-type", "text/html");
		response.setHeader("set-cookie", [`basket=7; Path=/; Domain=${domain}`, "openradius.view=stolen; Path=/"]);
		response.end(PAGE);
	});
	const sockets = new WebSocketServer({ server });
	sockets.on("connection", (socket) => socket.on("message", (data) => socket.send(`live: ${String(data)}`)));
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	cleanup.add(() => {
		for (const socket of sockets.clients) socket.terminate();
		server.closeAllConnections();
		server.close();
	});
	return (server.address() as AddressInfo).port;
}
