import { constant } from "@earendil-works/chord";
import { Effect } from "effect";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { Accounts } from "./accounts.ts";
import { Account } from "./contract.ts";

/** Serves `Account`. */
export const accountsFacet = Effect.map(Accounts, (accounts) =>
	defineFacet((host) => {
		host.serve(Account, (_params, caller) => {
			const person = accounts.person(personOf(caller).id);
			return {
				me: constant({ name: person?.name ?? "", owner: person?.owner ?? false }),
				organization: constant({ ...accounts.organization }),
				signInLink: async () => accounts.signInLink(personOf(caller).id),
			};
		});
	}),
);
