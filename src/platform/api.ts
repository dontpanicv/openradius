// What the gateway's routes share: JSON answers, refusals, bounded bodies checked by a schema, the caller's address.

import type { IncomingMessage } from "node:http";
import { Data, Effect, Schema } from "effect";
import { HttpServerRequest, HttpServerResponse } from "effect/http";

/** A request refused with `status` and an error code the clients know. */
export class Refusal extends Data.TaggedError("Refusal")<{
	readonly status: number;
	readonly error: string;
	readonly description?: string;
	readonly retryAfter?: number;
}> {}

/** `value` as an answer nobody caches. */
export function json(value: unknown, status = 200): HttpServerResponse.HttpServerResponse {
	return HttpServerResponse.jsonUnsafe(value, { status, headers: { "cache-control": "no-store" } });
}

/** An answer without a body. */
export const noContent = HttpServerResponse.empty({ status: 204 });

/** Answers a `Refusal` as the clients read it: `error` for OAuth's and the API's, `ok: false` for Radius's own form. */
export const answered = <R>(
	handler: Effect.Effect<HttpServerResponse.HttpServerResponse, Refusal, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
	Effect.catchTag(handler, "Refusal", ({ status, error, description, retryAfter }) =>
		Effect.succeed(
			HttpServerResponse.setHeaders(json({ ok: false, error, error_description: description }, status), {
				...(retryAfter === undefined ? {} : { "retry-after": String(retryAfter) }),
				...(status === 401 ? { "www-authenticate": `Bearer error="${error}"` } : {}),
			}),
		),
	);

/** The most bytes a request body to the API has: an access report of 10,000 admissions fits. */
const BODY_MAX = 1024 * 1024;

const readBody = Effect.gen(function* () {
	const request = yield* HttpServerRequest.HttpServerRequest;
	if (Number(request.headers["content-length"] ?? 0) > BODY_MAX) {
		return yield* new Refusal({ status: 413, error: "body_too_large" });
	}
	const text = yield* request.text.pipe(Effect.mapError(() => new Refusal({ status: 400, error: "invalid_request" })));
	if (text.length > BODY_MAX) return yield* new Refusal({ status: 413, error: "body_too_large" });
	return text;
});

/** The request's JSON body, checked against `schema`. */
export const jsonBody = <A, I>(schema: Schema.Codec<A, I>) =>
	Effect.flatMap(readBody, (text) => checked(Schema.fromJsonString(schema), text));

/** The request's form body, checked against `schema`. */
export const formBody = <A, I>(schema: Schema.Codec<A, I>) =>
	Effect.flatMap(readBody, (text) => checked(schema, Object.fromEntries(new URLSearchParams(text))));

/** `value` (wire input) checked against `schema`; refused without repeating what was sent. */
export const checked = <A, I>(schema: Schema.Codec<A, I>, value: unknown) =>
	Schema.decodeUnknownEffect(schema)(value).pipe(
		Effect.mapError(() => new Refusal({ status: 400, error: "invalid_request" })),
	);

/**
 * The address a request came from, for attempt limits. Behind a proxy on this machine it is the last address the proxy
 * appended; anyone else could write that header themselves, so theirs is not read.
 */
export function clientAddress(request: IncomingMessage): string {
	const peer = request.socket.remoteAddress ?? "unknown";
	const loopback = peer === "::1" || peer.startsWith("127.") || peer.startsWith("::ffff:127.");
	const forwarded = String(request.headers["x-forwarded-for"] ?? "")
		.split(",")
		.at(-1)
		?.trim();
	return loopback && forwarded ? forwarded : peer;
}
