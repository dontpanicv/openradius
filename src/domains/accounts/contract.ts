// The web app's side of the account. Passkeys and signing out go through Better Auth's own client (`web/auth-client.ts`).

import { bool, method, obj, remote, str } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

export const Account = remote("openradius.account", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: { me: obj({ name: str(), owner: bool() }), organization: obj({ id: str(), name: str() }) },
	methods: {
		/** A one-time link that signs this person in on another device. */
		signInLink: method(undefined, str()),
	},
});
