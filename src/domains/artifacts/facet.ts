import { Effect } from "effect";
import { followed } from "../../platform/changes.ts";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { Accounts } from "../accounts/index.ts";
import { Artifacts } from "./artifacts.ts";
import { Artifacts as ArtifactsObject, type ListedArtifact } from "./contract.ts";
import { ArtifactPages } from "./pages.ts";

/** Serves the web app's `Artifacts`. */
export const artifactsFacet = Effect.gen(function* () {
	const artifacts = yield* Artifacts;
	const pages = yield* ArtifactPages;
	const accounts = yield* Accounts;
	return defineFacet((host) => {
		host.serve(ArtifactsObject, (_params, caller, self) => {
			const person = personOf(caller).id;
			return {
				artifacts: followed(self, artifacts.changes, (): ListedArtifact[] =>
					artifacts.listFor(person).map((row) => ({
						id: row.id,
						title: row.title,
						shared: row.visibility === "organization",
						mine: row.userId === person,
						owner: accounts.person(row.userId)?.name ?? "",
						oldest: row.oldest,
						latest: row.latest,
						updatedAt: row.updatedAt,
						expiresAt: row.expiresAt,
					})),
				),
				open: async ({ id, version }) => pages.open(person, id, version) ?? null,
				show: async ({ id, to }) => {
					artifacts.show(person, id, to === "me" ? "private" : "organization");
					return null;
				},
				remove: async ({ id }) => {
					artifacts.remove(person, id);
					return null;
				},
			};
		});
	});
});
