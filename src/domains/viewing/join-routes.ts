// What the page of an invite link asks, signed in or not. Opening the page changes nothing and uses nothing up: mail
// scanners and chat previews open links too.

import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { answered, attemptKey, checked, json, jsonBody, Refusal } from "../../platform/api.ts";
import { AttemptLimit } from "../../platform/limits.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts, ADDRESS_HEADER } from "../accounts/index.ts";
import { Directory } from "../directory/index.ts";
import { Relay } from "../relay/index.ts";
import { Guests, type Joiner } from "./guests.ts";

const Path = Schema.Struct({ handle: Schema.String });

/** The link's token goes into an address: Pi Roam's own have these characters only. */
const Choice = Schema.Struct({
	token: Schema.String.check(Schema.isPattern(/^[\w.~-]{1,512}$/)),
	as: Schema.Literals(["guest", "account"]),
});

/** What the page shows of a link. */
export type JoinInfo = {
	readonly standing: "gone" | "offline" | "ready";
	readonly name?: string;
	readonly owner?: string;
	/** Who is signed in in this browser. */
	readonly me: string | null;
};

export const joinRoutes = Layer.unwrap(
	Effect.gen(function* () {
		const { shell } = yield* Settings;
		const accounts = yield* Accounts;
		const directory = yield* Directory;
		const relay = yield* Relay;
		const guests = yield* Guests;
		const attempts = new AttemptLimit(60, 60_000);

		const asked = Effect.gen(function* () {
			const request = yield* HttpServerRequest.HttpServerRequest;
			const retryAfter = attempts.take(attemptKey(request.headers[ADDRESS_HEADER] ?? ""));
			if (retryAfter > 0) return yield* new Refusal({ status: 429, error: "rate_limited", retryAfter });
			const { handle } = yield* checked(Path, yield* HttpRouter.params);
			const row = directory.byHandle(handle);
			const signedIn = yield* accounts.signedIn(new Headers({ cookie: request.headers.cookie ?? "" }));
			return { row, link: row && relay.link(row.id), signedIn, request };
		});

		const look = Effect.map(asked, ({ row, link, signedIn }) => {
			const me = signedIn?.person.name ?? null;
			if (row?.kind !== "pi") return json({ standing: "gone", me } satisfies JoinInfo);
			const owner = accounts.person(row.userId)?.name ?? "";
			const standing = link?.facts.joinPrefix === undefined ? "offline" : "ready";
			return json({ standing, name: row.name, owner, me } satisfies JoinInfo);
		});

		const enter = Effect.gen(function* () {
			const { row, link, signedIn, request } = yield* asked;
			// The session's cookie comes with requests from relayed pages too: only this app's own page may choose.
			if (request.headers.origin !== shell) return yield* new Refusal({ status: 403, error: "foreign_origin" });
			const { token, as } = yield* jsonBody(Choice);
			const prefix = link?.facts.joinPrefix;
			if (row?.kind !== "pi" || prefix === undefined) return yield* new Refusal({ status: 404, error: "not_found" });
			if (as === "account" && signedIn === undefined) {
				return yield* new Refusal({ status: 401, error: "not_signed_in" });
			}
			const joiner: Joiner =
				as === "account" && signedIn !== undefined
					? { kind: "person", person: signedIn.person.id, session: signedIn.session }
					: { kind: "nobody" };
			return json({ url: guests.invite(joiner, row, prefix + token) });
		});

		return Layer.mergeAll(
			HttpRouter.add("GET", "/api/join/:handle", answered(look)),
			HttpRouter.add("POST", "/api/join/:handle", answered(enter)),
		);
	}),
);
