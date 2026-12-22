// The host protocol as hosts speak it: `pi-server.host.v6` (Pi Roam) and `.v5` (pi-env), the same messages on the wire.
//
// A host socket carries control messages (JSON text) and data frames (binary: version, type, the channel's UUID, then
// the bytes) for HTTP channels. A WebSocket channel gets a socket of its own (`pi-server.channel.v1`).

import { Option, Schema } from "effect";

export const HOST_PROTOCOLS = { "pi-server.host.v6": "pi", "pi-server.host.v5": "env" } as const;

export type HostProtocol = keyof typeof HOST_PROTOCOLS;

/** A Pi's channel to a machine, on the same address hosts connect to. */
export const CLIENT_PROTOCOL = "pi-server.client.v2";

export const CHANNEL_PROTOCOL = "pi-server.channel.v1";

/** How many bytes a channel's sender may have on the way without credit for them. */
export const WINDOW_BYTES = 256 * 1024;

/** The largest frame hosts send is one window; a little more is let through. */
export const HOST_MESSAGE_MAX = 1024 * 1024;

/** The largest control message taken. Hosts keep theirs under 16 KiB. */
const CONTROL_MAX = 64 * 1024;

/** The largest WebSocket message a channel passes. */
export const CHANNEL_MESSAGE_MAX = 32 * 1024 * 1024;

/** The longest request path hosts take. */
export const PATH_MAX = 8192;

/** The most header pairs of a request or a response. */
export const HEADERS_MAX = 256;

/** Who opened a channel, as hosts read it. No principal at all is a public forward's visitor. */
export type Principal =
	| { readonly kind: "user"; readonly id: string; readonly organization_id: string; readonly joining?: true }
	| { readonly kind: "guest"; readonly id: string }
	| { readonly kind: "joining"; readonly id: string };

export type HeaderPairs = readonly (readonly [string, string])[];

/** A channel as the relay opens it: a browser's names its request, a Pi's own to a machine only who it is. */
export type Opening = {
	readonly principal?: Principal;
	readonly public_origin?: string;
	readonly request?: { readonly method: string; readonly path: string; readonly headers: HeaderPairs };
	/** The forward it is for (none: the Pi's own page). */
	readonly forward?: string;
};

export type RelayMessage =
	| { readonly type: "ping" | "pong" }
	| { readonly type: "connection_close"; readonly connection_id: string; readonly code: number }
	| { readonly type: "credit"; readonly connection_id: string; readonly bytes: number }
	| ({
			readonly type: "connection_open";
			readonly connection_id: string;
			readonly kind: "http" | "ws";
			readonly window?: number;
			readonly channel_ticket?: string;
	  } & Opening);

export function relayText(message: RelayMessage): string {
	return JSON.stringify({ version: 2, ...message });
}

const version = Schema.Literal(2);
const connection_id = Schema.String.check(Schema.isMaxLength(36));
const Pair = Schema.Tuple([Schema.String, Schema.String]);

const HostMessage = Schema.Union([
	Schema.Struct({ version, type: Schema.Literals(["ping", "pong"]) }),
	Schema.Struct({
		version,
		type: Schema.Literal("connection_close"),
		connection_id,
		code: Schema.optional(Schema.Int),
	}),
	Schema.Struct({
		version,
		type: Schema.Literal("credit"),
		connection_id,
		bytes: Schema.Int.check(Schema.isBetween({ minimum: 1, maximum: 2 ** 31 })),
	}),
	Schema.Struct({
		version,
		type: Schema.Literal("response"),
		connection_id,
		status: Schema.Int.check(Schema.isBetween({ minimum: 200, maximum: 599 })),
		headers: Schema.Array(Pair).check(Schema.isMaxLength(HEADERS_MAX)),
	}),
]);

export type HostMessage = typeof HostMessage.Type;

const decode = Schema.decodeUnknownOption(Schema.fromJsonString(HostMessage));

/** A host's control message (wire input); `undefined` for anything else. */
export function parseHostMessage(text: string): HostMessage | undefined {
	return text.length > CONTROL_MAX ? undefined : Option.getOrUndefined(decode(text));
}

const FRAME_VERSION = 2;
const FRAME_HEADER = 18;
const BYTES = 1;
const TEXT = 2;
const END = 3;

/** A data frame: some bytes of a channel, or its end. */
export type Frame = { readonly channel: string; readonly end: boolean; readonly payload: Buffer };

export function encodeFrame(channel: string, payload: Uint8Array | "end"): Buffer {
	const bytes = payload === "end" ? new Uint8Array() : payload;
	const frame = Buffer.allocUnsafe(FRAME_HEADER + bytes.byteLength);
	frame[0] = FRAME_VERSION;
	frame[1] = payload === "end" ? END : BYTES;
	frame.write(channel.replaceAll("-", ""), 2, "hex");
	frame.set(bytes, FRAME_HEADER);
	return frame;
}

/** The data frame `frame` is (wire input); `undefined` when it is none. */
export function decodeFrame(frame: Buffer): Frame | undefined {
	const type = frame[1];
	if (frame.byteLength < FRAME_HEADER || frame[0] !== FRAME_VERSION) return undefined;
	if (type !== BYTES && type !== TEXT && type !== END) return undefined;
	const hex = frame.toString("hex", 2, FRAME_HEADER);
	const channel = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
	return { channel, end: type === END, payload: frame.subarray(FRAME_HEADER) };
}
