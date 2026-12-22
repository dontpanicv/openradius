// The gateway's routes a Pi backs up through, as its `RadiusSyncRemote` calls them.

import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import type { SyncBody } from "@earendil-works/chord/sync";
import { SYNC_PROTOCOL } from "@earendil-works/chord/sync";
import { Data, Effect, Layer, Option, Schema, Stream } from "effect";
import { HttpRouter, HttpServerRequest, HttpServerResponse } from "effect/http";
import { json, noContent, type Refusal } from "../../platform/api.ts";
import { Directory } from "../directory/index.ts";
import { authenticated } from "../tokens/index.ts";
import { Backups, UploadError } from "./backups.ts";

/** An answer that is an error, in the form Radius gives these routes' errors. */
class Failure extends Data.TaggedError("Failure")<{
	readonly status: number;
	readonly code: string;
	readonly details?: Readonly<Record<string, unknown>>;
}> {}

const INVALID = new Failure({ status: 400, code: "invalid_request" });
const NOT_FOUND = new Failure({ status: 404, code: "not_found" });

const Sequence = Schema.NumberFromString.check(
	Schema.isInt(),
	Schema.isBetween({ minimum: 0, maximum: Number.MAX_SAFE_INTEGER }),
);

const Path = Schema.Struct({
	server: Schema.String.check(Schema.isPattern(/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/)),
	// It names a folder.
	session: Schema.optionalKey(Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-][A-Za-z0-9._-]{0,199}$/))),
	at: Schema.optionalKey(Sequence),
});

/** The largest description of a session. */
const META_MAX = 256 * 1024;

const Meta = Schema.fromJsonString(Schema.Record(Schema.String, Schema.Unknown));

const context = BACKGROUND_CONTEXT;

export const backupRoutes = Layer.unwrap(
	Effect.gen(function* () {
		const backups = yield* Backups;
		const directory = yield* Directory;

		/** Runs `work` on the caller's store, for the session and place their path names. */
		const work = <A>(run: () => Promise<A>) =>
			Effect.tryPromise({
				try: run,
				catch: (error) =>
					error instanceof UploadError
						? error.reason === "full"
							? new Failure({ status: 507, code: "backup_full" })
							: new Failure({ status: 408, code: "upload_stalled" })
						: error,
			}).pipe(
				Effect.catch((error) =>
					error instanceof Failure
						? Effect.fail(error)
						: // A disk that is gone or full, or a body cut short: the Pi tries again later.
							Effect.logWarning("A backup request failed", error).pipe(
								Effect.andThen(Effect.fail(new Failure({ status: 503, code: "backup_unavailable" }))),
							),
				),
			);

		/** Who asks, which session, and as which Pi. */
		const asked = Effect.gen(function* () {
			const { person } = yield* authenticated;
			const { headers, url } = yield* HttpServerRequest.HttpServerRequest;
			const path = Schema.decodeUnknownOption(Path)(yield* HttpRouter.params);
			if (Option.isNone(path)) return yield* INVALID;
			const { server, session = "", at = 0 } = path.value;
			const known = directory.byId(server);
			if (known !== undefined && known.userId !== person) return yield* NOT_FOUND;
			// Other rules than these would corrupt what is stored.
			if (headers["pi-sync-protocol"] !== String(SYNC_PROTOCOL)) {
				const details = { minProtocol: SYNC_PROTOCOL };
				return yield* new Failure({ status: 409, code: "protocol_too_old", details });
			}
			const remote = yield* work(() => backups.of(person));
			return { person, server, session, at, remote, query: new URL(url, "http://gateway").searchParams };
		});

		const sessions = Effect.gen(function* () {
			const { remote } = yield* asked;
			const listed = yield* work(() => remote.sessions(undefined, context));
			// All of them each time: a directory keeps no order of changes.
			return json({
				sessions: listed.sessions.map((session) => ({ ...session, meta: session.meta ?? null })),
				cursor: 0,
				more: false,
			});
		});

		const list = Effect.gen(function* () {
			const { remote, session } = yield* asked;
			const listing = yield* work(() => remote.list(session, context));
			return listing.batches.length + listing.snapshots.length === 0 ? yield* NOT_FOUND : json(listing);
		});

		const upload = Effect.gen(function* () {
			const { person, server, session, at, remote, query } = yield* asked;
			const to = Schema.decodeUnknownOption(Sequence)(query.get("to"));
			if (Option.isNone(to) || to.value <= at) return yield* INVALID;
			const body: SyncBody = Stream.toAsyncIterable((yield* HttpServerRequest.HttpServerRequest).stream);
			const archive = query.get("archive") === "1";
			const result = yield* work(() =>
				remote.putBatch(session, at, to.value, server, backups.admitted(person, body), context, { archive }),
			);
			switch (result.type) {
				case "created":
					backups.changes.tell();
					return json({ created: true }, 201);
				case "exists":
					return yield* new Failure({
						status: 409,
						code: "slot_taken",
						details: { to: result.to, device: result.device },
					});
				case "not_head":
					return yield* new Failure({ status: 409, code: "not_head", details: { head: result.head } });
				case "refused":
					return yield* new Failure({ status: 409, code: result.reason });
			}
		});

		const download = (kind: "getBatch" | "getSnapshot") =>
			Effect.gen(function* () {
				const { remote, session, at } = yield* asked;
				const body = yield* work(() => remote[kind](session, at, context));
				if (body === undefined) return yield* NOT_FOUND;
				return HttpServerResponse.stream(
					Stream.fromAsyncIterable(body, (error) => error),
					{ contentType: "application/gzip", headers: { "cache-control": "no-store" } },
				);
			});

		const readMeta = Effect.gen(function* () {
			const { remote, session } = yield* asked;
			const meta = yield* work(() => remote.getMeta(session, context));
			return meta === undefined ? yield* NOT_FOUND : json(meta);
		});

		const writeMeta = Effect.gen(function* () {
			const { person, remote, session } = yield* asked;
			const request = yield* HttpServerRequest.HttpServerRequest;
			if (Number(request.headers["content-length"] ?? META_MAX + 1) > META_MAX) return yield* INVALID;
			const text = yield* Effect.mapError(request.text, () => INVALID);
			const meta = Schema.decodeOption(Meta)(text);
			if (Option.isNone(meta)) return yield* INVALID;
			// Counted with the rest: descriptions alone could fill a disk.
			yield* work(async () => {
				for await (const _ of backups.admitted(person, once(text))) {
				}
			});
			yield* work(() => remote.putMeta(session, meta.value, context));
			return noContent;
		});

		const remove = Effect.gen(function* () {
			const { person, session } = yield* asked;
			yield* work(() => backups.remove(person, session));
			return noContent;
		});

		const SESSIONS = "/v1/servers/:server/sync/sessions";
		return Layer.mergeAll(
			HttpRouter.add("GET", SESSIONS, answered(sessions)),
			HttpRouter.add("GET", `${SESSIONS}/:session`, answered(list)),
			HttpRouter.add("DELETE", `${SESSIONS}/:session`, answered(remove)),
			HttpRouter.add("PUT", `${SESSIONS}/:session/batches/:at`, answered(upload)),
			HttpRouter.add("GET", `${SESSIONS}/:session/batches/:at`, answered(download("getBatch"))),
			HttpRouter.add("GET", `${SESSIONS}/:session/snapshots/:at`, answered(download("getSnapshot"))),
			HttpRouter.add("GET", `${SESSIONS}/:session/meta`, answered(readMeta)),
			HttpRouter.add("PUT", `${SESSIONS}/:session/meta`, answered(writeMeta)),
		);
	}),
);

async function* once(text: string): SyncBody {
	yield Buffer.from(text);
}

const failed = (status: number, code: string, details: Readonly<Record<string, unknown>> = {}) =>
	json({ error: { message: code, code, details } }, status);

const answered = <R>(
	handler: Effect.Effect<HttpServerResponse.HttpServerResponse, Failure | Refusal, R>,
): Effect.Effect<HttpServerResponse.HttpServerResponse, never, R> =>
	Effect.catchTags(handler, {
		Failure: ({ status, code, details }) => Effect.succeed(failed(status, code, details)),
		Refusal: ({ status, error }) => Effect.succeed(failed(status, error)),
	});
