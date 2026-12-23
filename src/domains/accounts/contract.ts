// The web app's side of the account. Passkeys and signing out go through Better Auth's own client (`web/auth-client.ts`).

import { arr, bool, method, obj, remote, type Static, str } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

/** Someone with an account here. */
export const ListedPerson = obj({ id: str(), name: str(), owner: bool() });

export type ListedPerson = Static<typeof ListedPerson>;

/** The accounts of this server, for its owner alone (anyone else sees none and changes nothing). */
export const People = remote("openradius.people", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: {
		people: arr(ListedPerson),
		/** Whether links make accounts: not where the server's settings list who may have one. */
		byLink: bool(),
	},
	methods: {
		/** A one-time link that makes another person's account. */
		add: method(undefined, str()),
		/** Removes a person with their Pis and machines here. */
		remove: method(obj({ id: str({ max: 64 }) })),
	},
});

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
