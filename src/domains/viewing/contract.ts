// Opening a Pi's page from the web app.

import { lit, method, nul, obj, remote, str, union } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";
import { ROUTE_MAX } from "../../platform/route.ts";

export const Viewing = remote("openradius.viewing", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	methods: {
		/** An address that opens a Pi's page at `path`, once and within a minute (`null`: not theirs to open). */
		open: method(obj({ server: str({ max: 64 }), path: str({ max: ROUTE_MAX }) }), union([str(), nul()])),
		/**
		 * What a tunnel address without a view leads to: a Pi's page (its server's id), or a private forward (an address
		 * that opens it, once). `null`: nothing this person may open.
		 */
		find: method(
			obj({ host: str({ max: 256 }), path: str({ max: ROUTE_MAX }) }),
			union([obj({ kind: lit("page"), server: str() }), obj({ kind: lit("forward"), url: str() }), nul()]),
		),
	},
});
