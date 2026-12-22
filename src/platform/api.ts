// What the gateway's routes share: JSON answers, refusals, bounded bodies checked by a schema, the caller's address.

import type { IncomingMessage } from "node:http";
import { isIPv6 } from "node:net";
import { Data, Effect, Schema, Stream } from "effect";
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

/** How long a request's body may take to come. */
const BODY_TIME = "30 seconds";

/** The request's body as text, of at most `max` bytes: refused as soon as it is too long, however it is sent, and when it doesn't come. */
export const textBody = (max: number) =>
	Effect.gen(function* () {
		const request = yield* HttpServerRequest.HttpServerRequest;
		const [chunks, tooLarge]: [Uint8Array[], Refusal] = [[], new Refusal({ status: 413, error: "body_too_large" })];
		let size = 0;
		yield* request.stream.pipe(
			Stream.mapError(() => new Refusal({ status: 400, error: "invalid_request" })),
			Stream.runForEach((chunk) => {
				size += chunk.byteLength;
				if (size > max) return Effect.fail(tooLarge);
				chunks.push(chunk);
				return Effect.void;
			}),
			Effect.timeoutOrElse({
				duration: BODY_TIME,
				orElse: () => Effect.fail(new Refusal({ status: 408, error: "body_timeout" })),
			}),
		);
		return Buffer.concat(chunks).toString("utf8");
	});

/** The request's JSON body, checked against `schema`. */
export const jsonBody = <A, I>(schema: Schema.Codec<A, I>) =>
	Effect.flatMap(textBody(BODY_MAX), (text) => checked(Schema.fromJsonString(schema), text));

/** The request's form body, checked against `schema`. */
export const formBody = <A, I>(schema: Schema.Codec<A, I>) =>
	Effect.flatMap(textBody(BODY_MAX), (text) => checked(schema, Object.fromEntries(new URLSearchParams(text))));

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

/** Whom attempts from `address` count for. One home has more IPv6 addresses than anyone could count: its network. */
export function attemptKey(address: string): string {
	if (!isIPv6(address) || address.startsWith("::ffff:")) return address;
	const [head = "", tail = ""] = address.split("::");
	const groups = [head, tail].map((part) => part.split(":").filter((group) => group !== ""));
	const zeros = Array.from({ length: Math.max(0, 8 - groups.flat().length) }, () => "0");
	return [...groups[0]!, ...zeros, ...groups[1]!].slice(0, 4).join(":");
}
