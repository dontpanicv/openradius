import { Effect } from "effect";
import { defineFacet, personOf } from "../../platform/chord.ts";
import { safeRoute } from "../../platform/route.ts";
import { Settings } from "../../platform/settings.ts";
import { Directory } from "../directory/index.ts";
import { tunnelHost } from "../relay/index.ts";
import { Viewing } from "./contract.ts";
import { Views } from "./views.ts";

/** Serves `Viewing`. */
export const viewingFacet = Effect.gen(function* () {
	const settings = yield* Settings;
	const directory = yield* Directory;
	const views = yield* Views;
	return defineFacet((host) => {
		host.serve(Viewing, (_params, caller) => {
			const { id: person, session } = personOf(caller);
			return {
				open: async ({ server, path }) => {
					const row = directory.byId(server);
					if (row === undefined) return null;
					return views.open({ person, means: { session } }, row, safeRoute(path) ?? "/") ?? null;
				},
				serverAt: async ({ host: at }) => {
					const label = tunnelHost(settings, at)?.label;
					const row = label === undefined ? undefined : directory.byLabel(label);
					return row !== undefined && directory.mayOpen(person, row) ? row.id : null;
				},
			};
		});
	});
});
