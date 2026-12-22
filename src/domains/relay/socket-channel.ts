// A browser's WebSocket through a host: joined to the socket the host opens for it. The browser's upgrade is answered
// only once that socket is there, so a refusal reaches the browser as one.

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocket, WebSocketServer } from "ws";
import type { Holder, HostLink } from "./host-link.ts";
import { CHANNEL_MESSAGE_MAX, type Opening } from "./protocol.ts";

export type SocketFailure = "busy" | "refused" | "failed" | "timeout";

export type SocketRelay = {
	readonly link: HostLink;
	readonly opening: Opening;
	readonly holder: Holder;
	readonly request: IncomingMessage;
	readonly socket: Duplex;
	readonly head: Buffer;
	readonly fail: (failure: SocketFailure) => void;
};

/** How long a host has to open its socket. */
const PAIR_MS = 15_000;

/** A direction holds back its source above this many unsent bytes, and lets it go below the low mark. */
const HIGH_BYTES = 256 * 1024;
const LOW_BYTES = 64 * 1024;

const PING_MS = 30_000;

/** The largest message of someone nobody let in, at a public forward: it is held whole, however slow its other side. */
const VISITOR_MESSAGE_MAX = 2 * 1024 * 1024;

/** Answers with the first subprotocol asked for: what hosts offer their own server. */
const browsersWith = (maxPayload: number) =>
	new WebSocketServer({
		noServer: true,
		perMessageDeflate: false,
		maxPayload,
		handleProtocols: (offered) => [...offered][0] ?? false,
	});
const people = browsersWith(CHANNEL_MESSAGE_MAX);
const visitors = browsersWith(VISITOR_MESSAGE_MAX);

export function relaySocket({ link, opening, holder, request, socket, head, fail }: SocketRelay): void {
	let over = false;
	const sockets: WebSocket[] = [];
	const end = (code: number, reason: string, failure: SocketFailure, quiet?: "quiet") => {
		if (over) return;
		over = true;
		clearTimeout(timer);
		channel?.close(quiet);
		for (const open of sockets) closeWith(open, code, reason);
		if (sockets.length < 2 && socket.writable) fail(failure);
	};
	const channel = link.openSocket(
		opening,
		holder,
		{
			response: () => {},
			data: () => {},
			end: () => {},
			credit: () => {},
			closed: (code) => end(1001, "", code === 1008 ? "refused" : "failed", "quiet"),
		},
		(host) => {
			clearTimeout(timer);
			sockets.push(host);
			host.on("error", () => end(1011, "", "failed"));
			host.on("close", (code, reason) => end(code, reason.toString("utf8"), "failed"));
			host.pause();
			socket.off("close", left);
			const browsers = opening.principal === undefined ? visitors : people;
			browsers.handleUpgrade(request, socket, head, (browser) => {
				if (over) return browser.terminate();
				sockets.push(browser);
				browser.on("error", () => end(1011, "", "failed"));
				browser.on("close", (code, reason) => end(code, reason.toString("utf8"), "failed"));
				pipe(host, browser);
				pipe(browser, host);
				host.resume();
				keepAlive(browser);
				keepAlive(host);
			});
			// It answers at once. One it refused, or whose browser just left, gets no socket and says nothing about it.
			if (sockets.length < 2) left();
		},
	);
	const left = () => end(1001, "", "failed");
	const timer = setTimeout(() => end(1011, "", "timeout"), PAIR_MS);
	socket.on("error", left);
	socket.on("close", left);
	if (channel === undefined) end(1013, "", "busy");
}

/** Passes `from`'s messages to `to`, pausing `from` while `to` is behind. */
function pipe(from: WebSocket, to: WebSocket): void {
	let unsent = 0;
	from.on("message", (data: Buffer, binary) => {
		if (to.readyState !== WebSocket.OPEN) return;
		unsent += data.byteLength;
		to.send(data, { binary }, () => {
			unsent -= data.byteLength;
			if (from.isPaused && unsent <= LOW_BYTES) from.resume();
		});
		if (unsent > HIGH_BYTES) from.pause();
	});
}

/** Ends `socket` when its other side stopped answering pings: a phone that left the network says nothing. */
function keepAlive(socket: WebSocket): void {
	let answered = true;
	const timer = setInterval(() => {
		// A paused socket reads no pong: it is being held back, not gone.
		if (!answered && !socket.isPaused) return socket.terminate();
		answered = socket.isPaused;
		socket.ping();
	}, PING_MS);
	socket.on("pong", () => {
		answered = true;
	});
	socket.on("close", () => clearInterval(timer));
}

function closeWith(socket: WebSocket, code: number, reason: string): void {
	if (socket.readyState !== WebSocket.OPEN) return;
	// A paused socket would never read the answer to its close.
	socket.resume();
	socket.close(sendable(code), reason);
	setTimeout(() => socket.terminate(), 5_000).unref();
}

/** A close code one side reported, as one the other may be sent: some are only ever reported. */
function sendable(code: number): number {
	if (code === 1005) return 1000;
	const valid = (code >= 1000 && code <= 1014 && code !== 1004 && code !== 1006) || (code >= 3000 && code <= 4999);
	return valid ? code : 1011;
}
