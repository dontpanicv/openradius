// Refusing a WebSocket upgrade: a plain HTTP answer on the socket.

import { type IncomingMessage, STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";

/** Whether `request` asks for a WebSocket as RFC 6455 has it: seen to before anything is opened for it. */
export function isWebSocket(request: IncomingMessage): boolean {
	const { upgrade, "sec-websocket-key": key, "sec-websocket-version": version } = request.headers;
	return (
		request.method === "GET" &&
		upgrade?.toLowerCase() === "websocket" &&
		version === "13" &&
		/^[+/0-9A-Za-z]{22}==$/.test(key ?? "")
	);
}

export function refuseUpgrade(
	socket: Duplex,
	status: number,
	error: string,
	headers: Record<string, string> = {},
): void {
	const body = JSON.stringify({ ok: false, error });
	const lines = Object.entries({
		"content-type": "application/json",
		"content-length": String(Buffer.byteLength(body)),
		connection: "close",
		...headers,
	}).map(([name, value]) => `${name}: ${value}`);
	socket.on("error", () => socket.destroy());
	socket.end([`HTTP/1.1 ${status} ${STATUS_CODES[status] ?? "Refused"}`, ...lines, "", body].join("\r\n"));
}
