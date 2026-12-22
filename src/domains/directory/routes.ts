// The gateway's routes about Pis and machines: listing and removing them, and what a Pi reports about itself.

import { Effect, Layer, Schema } from "effect";
import { HttpRouter, HttpServerRequest } from "effect/http";
import { answered, checked, json, jsonBody, noContent, Refusal } from "../../platform/api.ts";
import { Accounts } from "../accounts/index.ts";
import { authenticated } from "../tokens/index.ts";
import { Directory } from "./directory.ts";
import { serverName } from "./name.ts";

/** A person's id as Pis report it: this server's own have the form of one, others are kept all the same. */
const PersonId = Schema.String.check(Schema.isMinLength(1), Schema.isMaxLength(128));

const Report = Schema.Struct({
	users: Schema.Array(PersonId).check(Schema.isMaxLength(1_000)),
	admissions: Schema.Array(Schema.String.check(Schema.isUUID())).check(Schema.isMaxLength(10_000)),
});

const Name = Schema.Struct({ name: Schema.String.check(Schema.isMaxLength(256)) });

const Path = Schema.Struct({ server: Schema.String, organization: Schema.optional(Schema.String) });

const NOT_FOUND = new Refusal({ status: 404, error: "not_found" });

export const directoryRoutes = Layer.unwrap(
	Effect.gen(function* () {
		const directory = yield* Directory;
		const { organization } = yield* Accounts;

		/** The path's server, when the bearer's person owns it. */
		const own = Effect.gen(function* () {
			const { person } = yield* authenticated;
			const path = yield* checked(Path, yield* HttpRouter.params);
			const row = directory.byId(path.server);
			const here = path.organization === undefined || path.organization === organization.id;
			return row?.userId === person && here ? row : yield* NOT_FOUND;
		});

		const list = Effect.gen(function* () {
			const { person } = yield* authenticated;
			const request = yield* HttpServerRequest.HttpServerRequest;
			const kind = new URL(request.url, "http://gateway").searchParams.get("kind");
			const servers = directory.listFor(person).filter((row) => kind === null || row.kind === kind);
			return json({
				servers: servers.map((row) => ({
					serverId: row.id,
					kind: row.kind,
					name: row.name,
					organization,
					status: row.online ? "online" : "offline",
					lastSeenAt: new Date(row.online ? Date.now() : row.seenAt).toISOString(),
					...(row.shared ? { shared: true } : {}),
					...(row.online && row.kind === "pi" ? { bridge: "pi-host" } : {}),
				})),
			});
		});

		const report = Effect.gen(function* () {
			const row = yield* own;
			const { users, admissions } = yield* jsonBody(Report);
			directory.report(row.id, users, admissions);
			return noContent;
		});

		const rename = Effect.gen(function* () {
			const row = yield* own;
			const name = serverName((yield* jsonBody(Name)).name);
			if (name === undefined) return yield* new Refusal({ status: 400, error: "invalid_request" });
			directory.rename(row.id, name);
			return noContent;
		});

		const remove = Effect.gen(function* () {
			directory.remove((yield* own).id);
			return noContent;
		});

		return Layer.mergeAll(
			HttpRouter.add("GET", "/v1/pi/servers", answered(list)),
			HttpRouter.add("DELETE", "/v1/pi/servers/:organization/:server", answered(remove)),
			HttpRouter.add("PUT", "/v1/servers/:server/access", answered(report)),
			HttpRouter.add("PUT", "/v1/servers/:server/name", answered(rename)),
		);
	}),
);
