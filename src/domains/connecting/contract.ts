// The web app's side of Pi and machine sign-ins: approving them, and the list of those that stand.

import { arr, bool, int, method, nul, obj, oneOf, remote, type Static, str, union } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

const Kind = oneOf("pi", "machine");

/** What a Pi asks of the browser sign-in page, as its address names it. */
export const Authorization = obj({
	responseType: str({ max: 32 }),
	clientId: str({ max: 64 }),
	redirectUri: str({ max: 2048 }),
	scope: str({ max: 256 }),
	state: str({ max: 512 }),
	challenge: str({ max: 128 }),
	challengeMethod: str({ max: 16 }),
});

export type Authorization = Static<typeof Authorization>;

/** A device sign-in waiting for a decision: what it is, from where and since when. */
export const DeviceRequest = obj({ kind: Kind, address: str(), startedAt: int() });

export type DeviceRequest = Static<typeof DeviceRequest>;

/** A sign-in that stands. */
export const Connection = obj({ id: str(), kind: Kind, createdAt: int(), seenAt: int() });

export type Connection = Static<typeof Connection>;

export const Connections = remote("openradius.connections", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: { connections: arr(Connection) },
	methods: {
		/** Whether a browser sign-in's request is one that can be granted. */
		checkAuthorization: method(Authorization, bool()),
		/** Decides it: where the browser goes next (`null`: it was no valid request). */
		decideAuthorization: method(obj({ request: Authorization, approve: bool() }), union([str(), nul()])),
		/** The device sign-in with the code a person typed (`null`: none is waiting). */
		device: method(obj({ code: str({ max: 32 }) }), union([DeviceRequest, nul()])),
		/** Decides it; `false` when none is waiting any more. */
		decideDevice: method(obj({ code: str({ max: 32 }), approve: bool() }), bool()),
		/** The commands that connect a machine as this person's, once, until `expiresAt`. */
		addMachine: method(undefined, obj({ sh: str(), ps1: str(), expiresAt: int() })),
		revoke: method(obj({ id: str({ max: 64 }) })),
	},
});
