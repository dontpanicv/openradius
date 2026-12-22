// Who may see which tunnel origin: single-use grants that open one, and the view cookies they are exchanged for.
//
// A view names one host, one person and what they came with (a shell session or a Pi's grant). It ends when any of
// these does, when it is 12 hours old, or when the server no longer lets the person in.

import { and, eq, gt, isNull, lt } from "drizzle-orm";
import { Context, Effect, Layer, Schedule } from "effect";
import { Database } from "../../platform/database.ts";
import { AttemptLimit, ExpiringMap } from "../../platform/limits.ts";
import { hashOf, newSecret } from "../../platform/random.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory, type ServerRow } from "../directory/index.ts";
import { originOf, tunnelHost } from "../relay/index.ts";
import { Tokens } from "../tokens/index.ts";
import { view } from "./schema.ts";

/** What someone opens a view with: their browser's session, or the grant of a Pi acting for them. */
export type Means = { readonly session: string } | { readonly grant: string };

export type Viewer = { readonly person: string; readonly means: Means };

/** A view as a request shows it. */
export type View = typeof view.$inferSelect;

type Grant = Viewer & { readonly host: string; readonly server: string };

/** How long an unused grant lasts. */
const GRANT_MS = 60_000;

export const VIEW_MS = 12 * 60 * 60_000;

type ViewsShape = {
	/** An address that opens `path` of server `row`'s page for `viewer`, once; of its private forward, named one. */
	readonly open: (viewer: Viewer, row: ServerRow, path: string, forward?: string) => string | undefined;
	/** Exchanges a grant at `host` for a view cookie's value. */
	readonly exchange: (token: string, host: string) => string | undefined;
	/** The view `cookie` is at `host`, while it stands. */
	readonly find: (cookie: string, host: string) => View | undefined;
	/** Whether `of`'s person may still see its host: by it, or by a newer view of the same browser. */
	readonly stands: (of: View) => boolean;
	readonly leave: (cookie: string) => void;
};

export class Views extends Context.Service<Views, ViewsShape>()("openradius/viewing/Views") {
	static readonly layer = Layer.effect(
		Views,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const db = yield* Database;
			const accounts = yield* Accounts;
			const tokens = yield* Tokens;
			const directory = yield* Directory;
			const grants = new ExpiringMap<Grant>(GRANT_MS);
			// One person's must not push out the others': a page asks for one each time it is opened.
			const openings = new AttemptLimit(300, GRANT_MS);

			const meansStand = (means: Means) =>
				"session" in means ? accounts.sessionStands(means.session) : tokens.stands(means.grant);
			/** A machine has no page of its own. A private forward is its owner's alone, whoever else the Pi lets in. */
			const mayView = (person: string, row: ServerRow, host: string) => {
				const kind = tunnelHost(settings, host)?.kind;
				if (kind === "forward") return row.userId === person;
				return kind === "page" && row.kind === "pi" && directory.mayOpen(person, row);
			};
			const allowed = ({ host, serverId, userId, sessionId, grantId }: View) => {
				const row = directory.byId(serverId);
				const means = sessionId !== null ? { session: sessionId } : { grant: grantId ?? "" };
				return row !== undefined && mayView(userId, row, host) && meansStand(means);
			};

			yield* Effect.sync(() => db.delete(view).where(lt(view.expiresAt, Date.now())).run()).pipe(
				Effect.repeat(Schedule.spaced("1 hour")),
				Effect.forkScoped,
			);

			return Views.of({
				open: ({ person, means }, row, path, forward) => {
					const name = forward === undefined ? row.label : `fwd--${row.label}--${forward}`;
					const url = new URL("/__grant", originOf(settings, name));
					if (!mayView(person, row, url.host) || openings.take(person) > 0) return undefined;
					const token = newSecret();
					grants.set(token, { person, means, host: url.host, server: row.id });
					url.searchParams.set("token", token);
					url.searchParams.set("path", path);
					return url.href;
				},
				exchange: (token, host) => {
					const grant = grants.take(token);
					const row = grant && directory.byId(grant.server);
					if (grant?.host !== host || row === undefined) return undefined;
					if (!mayView(grant.person, row, host) || !meansStand(grant.means)) return undefined;
					const cookie = newSecret();
					const { means } = grant;
					db.insert(view)
						.values({
							hash: hashOf(cookie),
							host,
							serverId: row.id,
							userId: grant.person,
							sessionId: "session" in means ? means.session : null,
							grantId: "grant" in means ? means.grant : null,
							expiresAt: Date.now() + VIEW_MS,
						})
						.run();
					return cookie;
				},
				find: (cookie, host) => {
					const found = db
						.select()
						.from(view)
						.where(and(eq(view.hash, hashOf(cookie)), eq(view.host, host), gt(view.expiresAt, Date.now())))
						.get();
					return found !== undefined && allowed(found) ? found : undefined;
				},
				stands: (of) => {
					const { host, userId, sessionId, grantId } = of;
					const live = db
						.select({ hash: view.hash })
						.from(view)
						.where(
							and(
								eq(view.host, host),
								eq(view.userId, userId),
								sessionId === null ? isNull(view.sessionId) : eq(view.sessionId, sessionId),
								grantId === null ? isNull(view.grantId) : eq(view.grantId, grantId),
								gt(view.expiresAt, Date.now()),
							),
						)
						.get();
					return live !== undefined && allowed(of);
				},
				leave: (cookie) =>
					void db
						.delete(view)
						.where(eq(view.hash, hashOf(cookie)))
						.run(),
			});
		}),
	);
}
