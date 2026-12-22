import { invalid } from "@earendil-works/chord";
import { Effect } from "effect";
import { followed } from "../../platform/changes.ts";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { AttemptLimit } from "../../platform/limits.ts";
import { clientOf, Tokens } from "../tokens/index.ts";
import { type Connection, Connections } from "./contract.ts";
import { SignIns } from "./sign-ins.ts";

/** Serves `Connections`. */
export const connectingFacet = Effect.gen(function* () {
	const tokens = yield* Tokens;
	const signIns = yield* SignIns;
	// A person types few codes; someone guessing them needs many.
	const guesses = new AttemptLimit(20, 10 * 60_000);
	const enrollments = new AttemptLimit(30, 10 * 60_000);
	return defineFacet((host) => {
		host.serve(Connections, (_params, caller, self) => {
			const person = personOf(caller).id;
			const guess = () => {
				if (guesses.take(person) > 0) throw invalid("args", "Too many codes. Try again in a few minutes.");
			};
			return {
				connections: followed(self, tokens.changes, (): Connection[] =>
					tokens.grantsOf(person).map(({ client, ...grant }) => ({ ...grant, kind: clientOf(client)?.kind ?? "pi" })),
				),
				checkAuthorization: async (request) => signIns.check(request),
				decideAuthorization: async ({ request, approve }) => signIns.decide(request, person, approve) ?? null,
				device: async ({ code }) => {
					guess();
					return signIns.device(code) ?? null;
				},
				decideDevice: async ({ code, approve }) => {
					guess();
					return signIns.decideDevice(code, person, approve);
				},
				addMachine: async () => {
					if (enrollments.take(person) > 0) throw invalid("args", "Too many codes. Try again in a few minutes.");
					const { code: _code, ...enrollment } = signIns.enroll(person);
					return enrollment;
				},
				revoke: async ({ id }) => {
					if (tokens.grantsOf(person).some((grant) => grant.id === id)) tokens.revoke(id);
					return null;
				},
			};
		});
	});
});
