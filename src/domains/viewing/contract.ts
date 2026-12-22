// Opening a Pi's page from the web app.

import { method, nul, obj, remote, str, union } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

export const Viewing = remote("openradius.viewing", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	methods: {
		/** An address that opens a Pi's page at `path`, once and within a minute (`null`: not theirs to open). */
		open: method(obj({ server: str({ max: 64 }), path: str({ max: 4096 }) }), union([str(), nul()])),
		/** Which server's page a tunnel host is (`null`: none this person may open). */
		serverAt: method(obj({ host: str({ max: 256 }) }), union([str(), nul()])),
	},
});
