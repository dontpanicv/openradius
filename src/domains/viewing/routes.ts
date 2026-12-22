// The gateway's routes that open a Pi: a grant for the desktop app, and where a page whose cookie expired is sent.

import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { answered, checked, json, Refusal } from "../../platform/api.ts";
import { safeRoute } from "../../platform/route.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory } from "../directory/index.ts";
import { authenticated } from "../tokens/index.ts";
import { framedNotice } from "./pages.ts";
import { Views } from "./views.ts";

const Path = Schema.Struct({ organization: Schema.String, server: Schema.String });

export const viewingRoutes = Layer.unwrap(
	Effect.gen(function* () {
		const { shell } = yield* Settings;
		const { organization } = yield* Accounts;
		const directory = yield* Directory;
		const views = yield* Views;

		const query = Effect.map(
			HttpServerRequest.HttpServerRequest,
			(request) => new URL(request.url, "http://gateway").searchParams,
		);

		const open = Effect.gen(function* () {
			const { person, grant } = yield* authenticated;
			const path = yield* checked(Path, yield* HttpRouter.params);
			const route = safeRoute((yield* query).get("path") ?? "/");
			if (route === undefined) return yield* new Refusal({ status: 400, error: "invalid_request" });
			const row = path.organization === organization.id ? directory.byId(path.server) : undefined;
			const url = row && views.open({ person, means: { grant } }, row, route);
			return url === undefined ? yield* new Refusal({ status: 404, error: "not_found" }) : json({ url });
		});

		/** In a tab, on to the shell. In the shell's own frame, which can't show the shell, it tells the shell instead. */
		const forward = Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;
			if (request.headers["sec-fetch-dest"] === "iframe") return framedNotice(shell);
			return HttpServerResponse.redirect(`${shell}/forward?${yield* query}`);
		});

		return Layer.mergeAll(
			HttpRouter.add("POST", "/v1/pi/servers/:organization/:server/open", answered(open)),
			HttpRouter.add("GET", "/pi/forward", forward),
		);
	}),
);
