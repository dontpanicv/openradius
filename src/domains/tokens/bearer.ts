// The bearer check the API's routes and sockets start with.

import { Effect } from "effect";
import { HttpServerRequest } from "effect/http";
import { Refusal } from "../../platform/api.ts";
import { type Bearer, Tokens } from "./tokens.ts";

/**
 * A Pi's bearer, or a refusal. A machine's opens no route: it is good for that machine's own connection alone, so
 * whoever takes over a machine does not get at the account's other machines and Pis.
 */
export const authenticated: Effect.Effect<Bearer, Refusal, Tokens | HttpServerRequest.HttpServerRequest> = Effect.gen(
	function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const bearer = bearerIn(request.headers.authorization, yield* Tokens);
		if (bearer === undefined) return yield* new Refusal({ status: 401, error: "invalid_token" });
		if (bearer.client !== "pi-gateway") return yield* new Refusal({ status: 403, error: "insufficient_scope" });
		return bearer;
	},
);

/** Whom the `Authorization` header `value` stands for. */
export function bearerIn(value: string | undefined, tokens: Tokens["Service"]): Bearer | undefined {
	const token = /^Bearer ([\w-]{1,256})$/i.exec(value ?? "")?.[1];
	return token === undefined ? undefined : tokens.bearer(token);
}
