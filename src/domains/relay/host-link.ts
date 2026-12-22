// One connected host: its socket, its heartbeat and its open channels.
//
// Plain callbacks, not effects: every byte of every relayed page passes here.

import { randomUUID } from "node:crypto";
import { WebSocket } from "ws";
import { newSecret } from "../../platform/random.ts";
import {
	decodeFrame,
	encodeFrame,
	type HeaderPairs,
	type Opening,
	parseHostMessage,
	type RelayMessage,
	relayText,
	WINDOW_BYTES,
} from "./protocol.ts";

/** What a channel hears from its host. After `closed` it hears nothing more. */
export type ChannelListener = {
	response(status: number, headers: HeaderPairs): void;
	data(payload: Buffer): void;
	end(): void;
	/** The host took `bytes` of what was sent. */
	credit(bytes: number): void;
	/** The host ended it, with its close code, or the host is gone (`undefined`). */
	closed(code: number | undefined): void;
};

/** An open channel, towards its host. */
export type Channel = {
	readonly id: string;
	send(payload: Uint8Array | "end"): void;
	credit(bytes: number): void;
	/** Ends it; the host is told unless `quiet` (it ended there already). */
	close(quiet?: "quiet"): void;
};

/** Who a channel is for: `stands` says whether they may still have it. */
export type Holder = { readonly stands: () => boolean };

type Entry = { readonly listener: ChannelListener; readonly holder: Holder; readonly end: () => void };

type Waiting = { readonly ticket: string | undefined; readonly paired: (socket: WebSocket) => void };

/** What a host is, from its connect. */
export type HostFacts = {
	readonly server: string;
	readonly grant: string;
	readonly tickets: boolean;
	/** The path its invite page and all it needs lie under (none: it takes no one by link). */
	readonly joinPrefix: string | undefined;
};

/** The most channels of each kind one host has open: a person's few browsers stay far below. */
const CHANNELS_MAX = { http: 512, ws: 128 } as const;

/** The most of them that visitors of its public forwards have: they can't take all of its owner's. */
const VISITORS_MAX = { http: 64, ws: 16 } as const;

const BEAT_MS = 10_000;
const PING_AFTER_MS = 25_000;
const LOST_AFTER_MS = 75_000;

/** A host that keeps sending what is no message is not one. */
const INVALID_MAX = 100;

export class HostLink {
	readonly facts: HostFacts;
	readonly #socket: WebSocket;
	readonly #channels = new Map<string, Entry>();
	readonly #open = { http: 0, ws: 0 };
	readonly #visitors = { http: 0, ws: 0 };
	readonly #waiting = new Map<string, Waiting>();
	readonly #beat: NodeJS.Timeout;
	#heard = Date.now();
	#invalid = 0;

	constructor(socket: WebSocket, facts: HostFacts, gone: () => void) {
		this.facts = facts;
		this.#socket = socket;
		socket.on("message", (data: Buffer, binary) => {
			this.#heard = Date.now();
			if (binary) this.#frame(data);
			else this.#control(data.toString("utf8"));
		});
		socket.on("error", () => socket.terminate());
		socket.on("close", () => {
			clearInterval(this.#beat);
			for (const { listener, end } of [...this.#channels.values()]) {
				end();
				listener.closed(undefined);
			}
			gone();
		});
		this.#beat = setInterval(() => {
			const silent = Date.now() - this.#heard;
			if (silent > LOST_AFTER_MS) socket.terminate();
			else if (silent > PING_AFTER_MS) this.#say({ type: "ping" });
		}, BEAT_MS);
	}

	/** Ends the link, as hosts read `code` and `reason`. */
	close(code: number, reason: string): void {
		this.#socket.close(code, reason);
		// A host that does not answer the close is cut off.
		setTimeout(() => this.#socket.terminate(), 5_000).unref();
	}

	/** Opens an HTTP channel; `undefined` when too many are open. */
	openHttp(opening: Opening, holder: Holder, listener: ChannelListener): Channel | undefined {
		return this.#opened("http", { ...opening, window: WINDOW_BYTES }, holder, listener);
	}

	/** Opens a WebSocket channel; its host connects its own socket for it, which `paired` gets. */
	openSocket(
		opening: Opening,
		holder: Holder,
		listener: ChannelListener,
		paired: (socket: WebSocket) => void,
	): Channel | undefined {
		const ticket = this.facts.tickets ? newSecret() : undefined;
		const channel = this.#opened("ws", { ...opening, channel_ticket: ticket }, holder, listener);
		if (channel !== undefined) this.#waiting.set(channel.id, { ticket, paired });
		return channel;
	}

	/**
	 * Who waits for the host's socket of channel `id`, taken out: with the ticket it was given, or as the host itself
	 * (`undefined`) when it asked for none or lost it.
	 */
	take(id: string, ticket: string | undefined): ((socket: WebSocket) => void) | undefined {
		const waiting = this.#waiting.get(id);
		if (waiting === undefined || (ticket !== undefined && ticket !== waiting.ticket)) return undefined;
		this.#waiting.delete(id);
		return waiting.paired;
	}

	/** Ends every channel whose holder may no longer have it. */
	sweep(): void {
		for (const [id, { listener, holder, end }] of [...this.#channels]) {
			if (holder.stands()) continue;
			end();
			this.#say({ type: "connection_close", connection_id: id, code: 1008 });
			listener.closed(1008);
		}
	}

	#opened(
		kind: "http" | "ws",
		opening: Opening & { readonly window?: number; readonly channel_ticket?: string },
		holder: Holder,
		listener: ChannelListener,
	): Channel | undefined {
		if (this.#open[kind] >= CHANNELS_MAX[kind] || this.#socket.readyState !== WebSocket.OPEN) return undefined;
		const visitor = opening.principal === undefined ? 1 : 0;
		if (visitor === 1 && this.#visitors[kind] >= VISITORS_MAX[kind]) return undefined;
		const id = randomUUID();
		const end = () => {
			if (!this.#channels.delete(id)) return;
			this.#open[kind]--;
			this.#visitors[kind] -= visitor;
			this.#waiting.delete(id);
		};
		this.#open[kind]++;
		this.#visitors[kind] += visitor;
		this.#channels.set(id, { listener, holder, end });
		this.#say({ type: "connection_open", connection_id: id, kind, ...opening });
		return {
			id,
			send: (payload) => {
				if (this.#channels.has(id)) this.#socket.send(encodeFrame(id, payload));
			},
			credit: (bytes) => {
				if (this.#channels.has(id)) this.#say({ type: "credit", connection_id: id, bytes });
			},
			close: (quiet) => {
				if (!this.#channels.has(id)) return;
				end();
				if (quiet === undefined) this.#say({ type: "connection_close", connection_id: id, code: 1000 });
			},
		};
	}

	#say(message: RelayMessage): void {
		if (this.#socket.readyState === WebSocket.OPEN) this.#socket.send(relayText(message));
	}

	#frame(data: Buffer): void {
		const frame = decodeFrame(data);
		if (frame === undefined) return this.#wrong();
		// A frame of a channel that just ended is no mistake of the host's.
		const listener = this.#channels.get(frame.channel)?.listener;
		if (frame.end) listener?.end();
		else listener?.data(frame.payload);
	}

	#control(text: string): void {
		const message = parseHostMessage(text);
		if (message === undefined) return this.#wrong();
		switch (message.type) {
			case "ping":
				return this.#say({ type: "pong" });
			case "pong":
				return;
			case "credit":
				return this.#channels.get(message.connection_id)?.listener.credit(message.bytes);
			case "response":
				return this.#channels.get(message.connection_id)?.listener.response(message.status, message.headers);
			case "connection_close": {
				const entry = this.#channels.get(message.connection_id);
				entry?.end();
				return entry?.listener.closed(message.code);
			}
		}
	}

	/** One wrong message costs nobody their page; a stream of them ends the link. */
	#wrong(): void {
		this.#invalid++;
		if (this.#invalid > INVALID_MAX) this.close(1008, "Too many invalid messages");
	}
}
