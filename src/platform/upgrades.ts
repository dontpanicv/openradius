// Refusing a WebSocket upgrade: a plain HTTP answer on the socket.

import { STATUS_CODES } from "node:http";
import type { Duplex } from "node:stream";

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
