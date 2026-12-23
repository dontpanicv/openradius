// Access and refresh tokens of Pis and machines.
//
// Better Auth has an OAuth provider, but it answers a replayed refresh token by deleting every token its client has for
// that user. All of a person's Pis are one client, so one Pi restored from a backup would sign out all the others. Here
// a replay ends its own grant only.
//
// A refresh token is exchanged once. The new one is `fresh` until its client is seen using it; until then the old one
// is answered again, since the first answer may have been lost on the way. Once a new one was used, the old one coming
// back means two clients hold it: the grant ends.

import { and, desc, eq, gt, inArray, lt, lte, ne } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";
import { Changes, tellAll } from "../../platform/changes.ts";
import { Database } from "../../platform/database.ts";
import { hashOf, newId, newSecret } from "../../platform/random.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import type { Client } from "./clients.ts";
import { accessToken, grant, refreshToken } from "./schema.ts";

const DAY = 24 * 60 * 60_000;

/** A Pi that was off for this long signs in again. */
const REFRESH_MS = 180 * DAY;

/** How long exchanged tokens are kept to notice a replay. */
const SPENT_MS = 30 * DAY;

/** How many answers to one refresh token may get lost. Asked more often, somebody is trying it: the grant ends. */
const ANSWERS_MAX = 10;

/** How many exchanged tokens of a grant are kept, however young: a client could exchange them without end. */
const SPENT_MAX = 100;

/** How exact a grant's "last seen" is. */
const SEEN_MS = 60_000;

/** What a sign-in or a refresh answers. */
export type TokenSet = {
	readonly access: string;
	readonly refresh: string;
	readonly expiresIn: number;
	readonly scope: string;
};

/** Whom a bearer stands for: the person, and the grant it is of. */
export type Bearer = {
	readonly person: string;
	readonly grant: string;
	readonly client: Client["id"];
	/** The one machine it is for (`null`: a Pi's). */
	readonly server: string | null;
};

export type Grant = {
	readonly id: string;
	readonly client: Client["id"];
	readonly createdAt: number;
	readonly seenAt: number;
};

type TokensShape = {
	/** A new grant of `person` to `client`, for machine `server` alone when it names one. */
	readonly issue: (
		client: Client,
		person: string,
		scope: string,
		server?: string,
	) => TokenSet & { readonly grant: string };
	/** New tokens for refresh token `token` of `client`; `undefined` when it is none, too old or replayed. */
	readonly refresh: (client: Client["id"], token: string) => TokenSet | undefined;
	/** Whom access token `token` stands for, if it does. */
	readonly bearer: (token: string) => Bearer | undefined;
	/** Whether `grant` still stands. */
	readonly stands: (grant: string) => boolean;
	readonly grantsOf: (person: string) => readonly Grant[];
	readonly revoke: (grant: string) => void;
	/** Ends the grant that `token` (of either kind) belongs to, if any. */
	readonly revokeByToken: (client: Client["id"], token: string) => void;
	/** Calls `listener` with each grant that ends. */
	readonly onRevoke: (listener: (grant: string) => void) => void;
	readonly changes: Changes;
};

export class Tokens extends Context.Service<Tokens, TokensShape>()("openradius/tokens/Tokens") {
	static readonly layer = Layer.effect(
		Tokens,
		Effect.gen(function* () {
			const db = yield* Database;
			const { accessSeconds } = yield* Settings;
			const accounts = yield* Accounts;
			const changes = new Changes();
			const revokeListeners: ((grant: string) => void)[] = [];

			const give = (grantId: string, parent: string | null, scope: string): TokenSet => {
				const [access, refresh] = [newSecret(), newSecret()];
				const now = Date.now();
				db.insert(refreshToken)
					.values({ hash: hashOf(refresh), grantId, parent, state: "fresh", createdAt: now })
					.run();
				db.insert(accessToken)
					.values({ hash: hashOf(access), refresh: hashOf(refresh), expiresAt: now + accessSeconds * 1000 })
					.run();
				return { access, refresh, expiresIn: accessSeconds, scope };
			};

			/** The client holds `token`: other answers given in its place are void. */
			const confirm = (token: typeof refreshToken.$inferSelect): void => {
				if (token.state !== "fresh") return;
				db.update(refreshToken).set({ state: "used" }).where(eq(refreshToken.hash, token.hash)).run();
				if (token.parent === null) return;
				const siblings = and(
					eq(refreshToken.parent, token.parent),
					eq(refreshToken.state, "fresh"),
					ne(refreshToken.hash, token.hash),
				);
				for (const { hash } of db.select({ hash: refreshToken.hash }).from(refreshToken).where(siblings).all()) {
					db.delete(accessToken).where(eq(accessToken.refresh, hash)).run();
					db.update(refreshToken).set({ state: "dropped" }).where(eq(refreshToken.hash, hash)).run();
				}
			};

			const revoke = (id: string): void => {
				if (db.delete(grant).where(eq(grant.id, id)).run().changes === 0) return;
				tellAll(revokeListeners, id);
				changes.tell();
			};

			/** Whether refresh token `token`, exchanged before, may be answered again. */
			const answerLost = (hash: string): boolean => {
				const given = db
					.select({ state: refreshToken.state })
					.from(refreshToken)
					.where(eq(refreshToken.parent, hash))
					.limit(ANSWERS_MAX)
					.all();
				return given.length < ANSWERS_MAX && given.every(({ state }) => state === "fresh");
			};

			/** Forgets access tokens that ended, and exchanged refresh tokens of the grant, but `kept`, that are old or too many. */
			const prune = (grantId: string, kept: string, now: number): void => {
				db.delete(accessToken).where(lt(accessToken.expiresAt, now)).run();
				const exchanged = and(
					eq(refreshToken.grantId, grantId),
					inArray(refreshToken.state, ["spent", "dropped"]),
					// However old: its client may ask again, when the answer gets lost.
					ne(refreshToken.hash, kept),
				);
				const surplus = db
					.select({ createdAt: refreshToken.createdAt })
					.from(refreshToken)
					.where(exchanged)
					.orderBy(desc(refreshToken.createdAt))
					.limit(1)
					.offset(SPENT_MAX)
					.get();
				const until = Math.max(now - SPENT_MS, surplus?.createdAt ?? 0);
				db.delete(refreshToken)
					.where(and(exchanged, lte(refreshToken.createdAt, until)))
					.run();
			};

			const grantsOf = (person: string) =>
				db.select().from(grant).where(eq(grant.userId, person)).orderBy(grant.createdAt).all();
			accounts.onRemove((person) => {
				for (const { id } of grantsOf(person)) revoke(id);
			});

			return Tokens.of({
				issue: (client, person, scope, server) => {
					const id = newId("grt");
					const now = Date.now();
					db.insert(grant)
						.values({
							id,
							userId: person,
							clientId: client.id,
							scope,
							serverId: server ?? null,
							createdAt: now,
							seenAt: now,
						})
						.run();
					changes.tell();
					return { ...give(id, null, scope), grant: id };
				},
				refresh: (client, token) => {
					const now = Date.now();
					const found = db
						.select()
						.from(refreshToken)
						.innerJoin(grant, eq(grant.id, refreshToken.grantId))
						.where(and(eq(refreshToken.hash, hashOf(token)), eq(grant.clientId, client)))
						.get();
					if (found === undefined || found.refresh_token.createdAt < now - REFRESH_MS) return undefined;
					const { refresh_token: held, grant: of } = found;
					if (held.state === "dropped" || (held.state === "spent" && !answerLost(held.hash))) {
						revoke(of.id);
						return undefined;
					}
					return db.transaction(() => {
						confirm(held);
						db.update(refreshToken).set({ state: "spent" }).where(eq(refreshToken.hash, held.hash)).run();
						const given = give(of.id, held.hash, of.scope);
						prune(of.id, held.hash, now);
						return given;
					});
				},
				bearer: (token) => {
					const now = Date.now();
					const found = db
						.select()
						.from(accessToken)
						.innerJoin(refreshToken, eq(refreshToken.hash, accessToken.refresh))
						.innerJoin(grant, eq(grant.id, refreshToken.grantId))
						.where(eq(accessToken.hash, hashOf(token)))
						.get();
					if (found === undefined || found.access_token.expiresAt <= now) return undefined;
					confirm(found.refresh_token);
					const { id, userId, clientId, serverId, seenAt } = found.grant;
					if (seenAt < now - SEEN_MS) db.update(grant).set({ seenAt: now }).where(eq(grant.id, id)).run();
					return { person: userId, grant: id, client: clientId, server: serverId };
				},
				stands: (id) => db.select({ id: grant.id }).from(grant).where(eq(grant.id, id)).get() !== undefined,
				grantsOf: (person) =>
					grantsOf(person).map(({ id, clientId, createdAt, seenAt }) => ({ id, client: clientId, createdAt, seenAt })),
				revoke,
				revokeByToken: (client, token) => {
					const hash = hashOf(token);
					// Only a token that still opens something ends its grant: an old one from some log must not.
					const live = and(eq(accessToken.hash, hash), gt(accessToken.expiresAt, Date.now()));
					const refresh =
						db.select({ refresh: accessToken.refresh }).from(accessToken).where(live).get()?.refresh ?? hash;
					const found = db
						.select({ id: grant.id, state: refreshToken.state })
						.from(refreshToken)
						.innerJoin(grant, eq(grant.id, refreshToken.grantId))
						.where(and(eq(refreshToken.hash, refresh), eq(grant.clientId, client)))
						.get();
					if (found === undefined || found.state === "dropped") return;
					if (refresh === hash && found.state === "spent" && !answerLost(hash)) return;
					revoke(found.id);
				},
				onRevoke: (listener) => void revokeListeners.push(listener),
				changes,
			});
		}),
	);
}
