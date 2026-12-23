import { constant, forbidden } from "@earendil-works/chord";
import { Effect } from "effect";
import { followed } from "../../platform/changes.ts";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { Accounts } from "./accounts.ts";
import { Account, People } from "./contract.ts";

/** Serves `Account` and `People`. */
export const accountsFacet = Effect.map(Accounts, (accounts) =>
	defineFacet((host) => {
		host.serve(People, (_params, caller, self) => {
			const isOwner = () => accounts.person(personOf(caller).id)?.owner === true;
			const checkOwner = () => {
				if (!isOwner()) throw forbidden("Only the owner of this server changes who has an account.");
			};
			return {
				people: followed(self, accounts.changes, () => (isOwner() ? accounts.people().map((one) => ({ ...one })) : [])),
				byLink: constant(accounts.byLink),
				add: async () => {
					checkOwner();
					if (!accounts.byLink) throw forbidden("The settings of this server list who has an account.");
					return accounts.memberLink();
				},
				remove: async ({ id }) => {
					checkOwner();
					accounts.remove(id);
					return null;
				},
			};
		});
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
