// The web app's list of Pis and machines, live.

import { arr, bool, int, method, obj, oneOf, remote, type Static, str } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

/** A Pi or a machine the person may open: another person's when `shared`, `owner` naming them. */
export const ListedServer = obj({
	id: str(),
	kind: oneOf("pi", "machine"),
	name: str(),
	online: bool(),
	seenAt: int(),
	shared: bool(),
	owner: str(),
	/** The sign-in it uses (one of `Connections`), its owner's to see. */
	connection: str(),
});

export type ListedServer = Static<typeof ListedServer>;

export const Servers = remote("openradius.servers", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: { servers: arr(ListedServer) },
	methods: {
		/** Forgets one of the person's own and signs it out. */
		remove: method(obj({ id: str({ max: 64 }) })),
	},
});
