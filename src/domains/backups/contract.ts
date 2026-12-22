// What a person's Pis backed up here, in the web app, live.

import { int, method, nul, obj, remote, union } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

export const Backups = remote("openradius.backups", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {
		/** How many sessions there are, what they take, and when the last upload was (`null`: never one). */
		backups: obj({ sessions: int(), bytes: int(), at: union([int(), nul()]) }),
	},
	methods: {
		/** Deletes them all. A Pi that still backs up here starts anew. */
		remove: method(obj({})),
	},
});
