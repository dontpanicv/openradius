import { Effect } from "effect";
import { followed } from "../../platform/changes.ts";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { Accounts } from "../accounts/index.ts";
import { type ListedServer, Servers } from "./contract.ts";
import { Directory } from "./directory.ts";

/** Serves `Servers`. */
export const directoryFacet = Effect.gen(function* () {
	const directory = yield* Directory;
	const accounts = yield* Accounts;
	return defineFacet((host) => {
		host.serve(Servers, (_params, caller, self) => {
			const person = personOf(caller).id;
			return {
				servers: followed(self, directory.changes, (): ListedServer[] =>
					directory.listFor(person).map((row) => ({
						id: row.id,
						kind: row.kind === "pi" ? "pi" : "machine",
						name: row.name,
						online: row.online,
						seenAt: row.seenAt,
						shared: row.shared,
						owner: accounts.person(row.userId)?.name ?? "",
						connection: row.shared ? "" : row.grantId,
					})),
				),
				remove: async ({ id }) => {
					if (directory.byId(id)?.userId === person) directory.remove(id);
					return null;
				},
			};
		});
	});
});
