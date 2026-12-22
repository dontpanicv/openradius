// Coming in by a Pi's invite link. The link's token is the Pi's to check; this only carries people to the Pi's invite
// page and keeps what the Pi decides there.
//
// First a pass: an hour's leave to reach that page and what lies under it, as nobody yet or as a person with an account.
// When the Pi says it admitted a nobody (`x-radius-admit`), they become a guest with a cookie of 30 days, moved on while
// it is used. A guest counts only while the Pi's reports name them.

import { and, eq, gt, lt, sql } from "drizzle-orm";
import { Context, Effect, Layer, Schedule } from "effect";
import { Database } from "../../platform/database.ts";
import { ExpiringMap } from "../../platform/limits.ts";
import { hashOf, newSecret } from "../../platform/random.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory, type ServerRow } from "../directory/index.ts";
import { originOf } from "../relay/index.ts";
import { guest } from "./schema.ts";

/** Who has a pass: nobody yet, or a person by their browser's session. */
export type Joiner =
	{ readonly kind: "nobody" } | { readonly kind: "person"; readonly person: string; readonly session: string };

type Pass = {
	readonly host: string;
	readonly server: string;
	readonly joiner: Joiner;
	/** How many guests it made. */
	made: number;
};

/** A guest as their cookie shows them. */
export type Guest = typeof guest.$inferSelect;

const LINK_MS = 60_000;
export const PASS_MS = 60 * 60_000;
const DAY = 24 * 60 * 60_000;
export const GUEST_MS = 30 * DAY;

/** How long a new guest counts without a report that names them: one on its way may not know them yet. */
const UNREPORTED_MS = 30_000;

/** How many guests one pass makes: one, and more when the answer with the cookie was lost. */
const GUESTS_PER_PASS = 3;

/** A guest whose access ended is forgotten after this, when they came on their first day alone. */
const UNUSED_MS = 2 * DAY;

type GuestsShape = {
	/** An address that takes `joiner` to server `row`'s invite page at `path`, once. */
	readonly invite: (joiner: Joiner, row: ServerRow, path: string) => string;
	/** Exchanges such an address's token at `host` for a pass's cookie. */
	readonly exchange: (token: string, host: string) => string | undefined;
	/** The pass `cookie` is at `host`, while it stands. */
	readonly pass: (cookie: string, host: string) => Pass | undefined;
	/** The Pi admitted `id`, who came with `pass`: their cookie (`undefined`: the pass made enough guests). */
	readonly admit: (id: string, pass: Pass) => string | undefined;
	/** The guest `cookie` is at `host`; whether they still count is `stands`. */
	readonly find: (cookie: string, host: string) => Guest | undefined;
	readonly stands: (of: Guest) => boolean;
	/** Moves a guest's end on; whether it did, so their browser is told. */
	readonly renew: (of: Guest) => boolean;
	readonly leave: (cookie: string) => void;
};

export class Guests extends Context.Service<Guests, GuestsShape>()("openradius/viewing/Guests") {
	static readonly layer = Layer.effect(
		Guests,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const db = yield* Database;
			const accounts = yield* Accounts;
			const directory = yield* Directory;
			const links = new ExpiringMap<Pass>(LINK_MS);
			const passes = new ExpiringMap<Pass>(PASS_MS);
			/** Guests no report named yet, each until when they count all the same. */
			const unreported = new Map<string, { readonly server: string; readonly until: number }>();
			const stop = directory.changes.listen(() => {
				for (const [id, { server, until }] of unreported) {
					if (until < Date.now() || directory.admits(server, id)) unreported.delete(id);
				}
			});
			yield* Effect.addFinalizer(() => Effect.sync(stop));

			const sweep = () => {
				const now = Date.now();
				db.delete(guest).where(lt(guest.expiresAt, now)).run();
				for (const [id, { until }] of unreported) if (until < now) unreported.delete(id);
				// One who was here for longer stays, so they are told that their access ended.
				const unused = and(
					lt(guest.createdAt, now - UNUSED_MS),
					eq(guest.expiresAt, sql`${guest.createdAt} + ${GUEST_MS}`),
				);
				for (const { id, serverId } of db.select().from(guest).where(unused).all()) {
					if (!directory.admits(serverId, id)) db.delete(guest).where(eq(guest.id, id)).run();
				}
			};
			yield* Effect.sync(sweep).pipe(Effect.repeat(Schedule.spaced("1 hour")), Effect.forkScoped);

			return Guests.of({
				invite: (joiner, row, path) => {
					const url = new URL("/__join-link", originOf(settings, row.label));
					const token = newSecret();
					links.set(token, { host: url.host, server: row.id, joiner, made: 0 });
					url.searchParams.set("token", token);
					url.searchParams.set("path", path);
					return url.href;
				},
				exchange: (token, host) => {
					const link = links.take(token);
					if (link?.host !== host) return undefined;
					const cookie = newSecret();
					passes.set(cookie, link);
					return cookie;
				},
				pass: (cookie, host) => {
					const found = passes.get(cookie);
					if (found?.host !== host || directory.byId(found.server) === undefined) return undefined;
					const { joiner } = found;
					return joiner.kind === "nobody" || accounts.sessionStands(joiner.session) ? found : undefined;
				},
				admit: (id, pass) => {
					if (++pass.made > GUESTS_PER_PASS) return undefined;
					const { server, host } = pass;
					const cookie = newSecret();
					const now = Date.now();
					db.insert(guest)
						.values({ id, hash: hashOf(cookie), host, serverId: server, createdAt: now, expiresAt: now + GUEST_MS })
						.run();
					unreported.set(id, { server, until: now + UNREPORTED_MS });
					return cookie;
				},
				find: (cookie, host) =>
					db
						.select()
						.from(guest)
						.where(and(eq(guest.hash, hashOf(cookie)), eq(guest.host, host), gt(guest.expiresAt, Date.now())))
						.get(),
				stands: ({ id, serverId }) => {
					// Not by the Pi's word alone: a guest who left, or whose time is over, has no row any more.
					const here = and(eq(guest.id, id), gt(guest.expiresAt, Date.now()));
					if (db.select({ id: guest.id }).from(guest).where(here).get() === undefined) return false;
					return directory.admits(serverId, id) || (unreported.get(id)?.until ?? 0) > Date.now();
				},
				renew: ({ id, expiresAt }) => {
					if (expiresAt > Date.now() + GUEST_MS - DAY) return false;
					db.update(guest)
						.set({ expiresAt: Date.now() + GUEST_MS })
						.where(eq(guest.id, id))
						.run();
					return true;
				},
				leave: (cookie) =>
					void db
						.delete(guest)
						.where(eq(guest.hash, hashOf(cookie)))
						.run(),
			});
		}),
	);
}
