import { Effect } from "effect";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { Backups } from "./backups.ts";
import { Backups as BackupsObject } from "./contract.ts";

/** Serves the web app's `Backups`. */
export const backupsFacet = Effect.gen(function* () {
	const backups = yield* Backups;
	const run = Effect.runForkWith(yield* Effect.context());
	return defineFacet((host) => {
		host.serve(BackupsObject, (_params, caller, self) => {
			const person = personOf(caller).id;
			const read = async () => {
				const { sessions, bytes, at } = await backups.summary(person);
				return { sessions, bytes, at: at === undefined ? null : Math.floor(at) };
			};
			return {
				backups: self.follow(async (observer, context) => {
					let [reading, again] = [false, false];
					// Read once more after uploads that came while it was read, however many: they come in bursts.
					const update = async () => {
						if (reading) {
							again = true;
							return;
						}
						reading = true;
						do {
							again = false;
							const value = await read();
							observer.advance({ kind: "value", value, ops: [["r", value]], retired: false }, context);
						} while (again);
						reading = false;
					};
					const detach = backups.changes.listen(() => {
						update().catch((error: unknown) => {
							reading = false;
							run(Effect.logWarning("The backups could not be read", error));
						});
					});
					return { value: await read(), detach };
				}),
				remove: async () => {
					await backups.removeAll(person);
					return null;
				},
			};
		});
	});
});
