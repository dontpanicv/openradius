// The bearer check the API's routes and sockets start with.

import { ByteSize, Context, Effect } from "effect";
import { HttpIncomingMessage, HttpRouter, HttpServerRequest } from "effect/http";
import { answered, Refusal } from "../../platform/api.ts";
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

/** Whom the MCP call at hand is for: what a domain's tools ask. */
export class Caller extends Context.Service<Caller, Bearer>()("openradius/tokens/Caller") {}

/** The most bytes a call of a tool has: an artifact's text fits, escaped. */
const CALL_MAX = "8 MiB";

/** Lets a Pi's bearer through to the routes it is given to, as their `Caller`. */
export const callers = HttpRouter.middleware<{ provides: Caller }>()(
	Effect.map(
		Tokens,
		(tokens) => (route) =>
			Effect.matchEffect(Effect.provideService(authenticated, Tokens, tokens), {
				onFailure: (refusal) => answered(Effect.fail(refusal)),
				onSuccess: (bearer) =>
					route.pipe(
						Effect.provideService(Caller, bearer),
						Effect.provideService(HttpIncomingMessage.MaxBodySize, ByteSize.fromInputUnsafe(CALL_MAX)),
					),
			}),
	),
);
