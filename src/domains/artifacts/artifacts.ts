// Artifacts: pages that agents publish for people, each with its versions and a day it is deleted.
//
// They lie in the database, so one copy of it holds them too. Only its maker changes one; who may see it is its maker,
// or everyone with an account here. There are no public ones: those would need this server open to the internet.

import { and, count, desc, eq, gt, lt, min, or, sum } from "drizzle-orm";
import { Context, Effect, Layer, Schedule } from "effect";
import { Changes } from "../../platform/changes.ts";
import { Database } from "../../platform/database.ts";
import { randomHex } from "../../platform/random.ts";
import { Accounts } from "../accounts/index.ts";
import { type ArtifactType, artifact, artifactVersion, type Visibility } from "./schema.ts";

const DAY_S = 24 * 60 * 60;

export const TTL_DEFAULT_S = 90 * DAY_S;
export const TTL_MAX_S = 365 * DAY_S;

export const CONTENT_MAX = 4 * 1024 * 1024;
/** What one person's artifacts take together. */
const PERSON_MAX = 250 * 1024 * 1024;
const ARTIFACTS_MAX = 500;
/** The versions kept of one: the oldest go first. */
const VERSIONS_MAX = 50;

/** An artifact as someone who may see it does. */
export type Seen = typeof artifact.$inferSelect & { readonly oldest: number };

export type Version = Omit<typeof artifactVersion.$inferSelect, "content" | "artifactId">;

export type Publication = {
	readonly type: ArtifactType;
	readonly content: string;
	readonly note: string | undefined;
	/** As it was, or as it starts (`undefined`). */
	readonly title: string | undefined;
	readonly visibility: Visibility | undefined;
	readonly ttlSeconds: number | undefined;
};

/** Why something was not published. */
export type Unpublished = "too-large" | "too-many" | "not-found";

type ArtifactsShape = {
	/** Publishes a new artifact of `person`'s, or a new version of theirs named `id`. */
	readonly publish: (person: string, publication: Publication, id?: string) => Seen | Unpublished;
	/** Those `person` may see, newest first. */
	readonly listFor: (person: string) => readonly Seen[];
	readonly find: (person: string, id: string) => Seen | undefined;
	readonly versions: (person: string, id: string) => readonly Version[];
	/** What version `version` (the newest unless given) says. */
	readonly read: (
		person: string,
		id: string,
		version?: number,
	) => { readonly type: ArtifactType; readonly content: string; readonly version: number } | undefined;
	/** Changes one of `person`'s own; whether there is one. */
	readonly show: (person: string, id: string, visibility: Visibility) => boolean;
	/** Has one of `person`'s own live for `ttlSeconds` from now. */
	readonly keep: (person: string, id: string, ttlSeconds: number) => boolean;
	readonly remove: (person: string, id: string) => boolean;
	readonly changes: Changes;
};

export class Artifacts extends Context.Service<Artifacts, ArtifactsShape>()("openradius/artifacts/Artifacts") {
	static readonly layer = Layer.effect(
		Artifacts,
		Effect.gen(function* () {
			const db = yield* Database;
			const accounts = yield* Accounts;
			const changes = new Changes();
			// Someone removed takes theirs along.
			const stop = accounts.changes.listen(changes.tell);
			yield* Effect.addFinalizer(() => Effect.sync(stop));

			yield* Effect.sync(() => {
				const { changes: gone } = db.delete(artifact).where(lt(artifact.expiresAt, Date.now())).run();
				if (gone > 0) changes.tell();
			}).pipe(Effect.repeat(Schedule.spaced("10 minutes")), Effect.forkScoped);

			const live = () => gt(artifact.expiresAt, Date.now());
			const own = (person: string, id: string) => and(eq(artifact.id, id), eq(artifact.userId, person), live());
			const visible = (person: string) =>
				and(or(eq(artifact.userId, person), eq(artifact.visibility, "organization")), live());
			const seen = (row: typeof artifact.$inferSelect): Seen => {
				const kept = eq(artifactVersion.artifactId, row.id);
				const { oldest } = db
					.select({ oldest: min(artifactVersion.version) })
					.from(artifactVersion)
					.where(kept)
					.get()!;
				return { ...row, oldest: oldest ?? row.latest };
			};
			const find = (person: string, id: string) => {
				const row = db
					.select()
					.from(artifact)
					.where(and(eq(artifact.id, id), visible(person)))
					.get();
				return row && seen(row);
			};

			/** Whether `person`'s artifacts may take `more` bytes. */
			const fits = (person: string, more: number) => {
				const { used } = db
					.select({ used: sum(artifactVersion.bytes).mapWith(Number) })
					.from(artifactVersion)
					.innerJoin(artifact, eq(artifact.id, artifactVersion.artifactId))
					.where(eq(artifact.userId, person))
					.get()!;
				return (used ?? 0) + more <= PERSON_MAX;
			};

			const changed = (happened: boolean) => {
				if (happened) changes.tell();
				return happened;
			};

			return Artifacts.of({
				publish: (person, publication, id) => {
					const { type, content, note, title, visibility } = publication;
					const bytes = Buffer.byteLength(content);
					if (bytes > CONTENT_MAX || !fits(person, bytes)) return "too-large";
					const now = Date.now();
					const published = db.transaction((): Seen | Unpublished => {
						const before = id === undefined ? undefined : db.select().from(artifact).where(own(person, id)).get();
						if (id !== undefined && before === undefined) return "not-found";
						if (before === undefined) {
							const { has } = db.select({ has: count() }).from(artifact).where(eq(artifact.userId, person)).get()!;
							if (has >= ARTIFACTS_MAX) return "too-many";
						}
						const ttlSeconds = publication.ttlSeconds ?? before?.ttlSeconds ?? TTL_DEFAULT_S;
						const row = {
							id: before?.id ?? randomHex(12),
							userId: person,
							title: title ?? before?.title ?? "Untitled",
							visibility: visibility ?? before?.visibility ?? "private",
							latest: (before?.latest ?? 0) + 1,
							ttlSeconds,
							createdAt: before?.createdAt ?? now,
							updatedAt: now,
							expiresAt: now + ttlSeconds * 1000,
						};
						db.insert(artifact).values(row).onConflictDoUpdate({ target: artifact.id, set: row }).run();
						db.insert(artifactVersion)
							.values({
								artifactId: row.id,
								version: row.latest,
								type,
								note: note ?? null,
								content,
								bytes,
								createdAt: now,
							})
							.run();
						const old = lt(artifactVersion.version, row.latest - VERSIONS_MAX + 1);
						db.delete(artifactVersion)
							.where(and(eq(artifactVersion.artifactId, row.id), old))
							.run();
						return seen(row);
					});
					changed(typeof published !== "string");
					return published;
				},
				listFor: (person) =>
					db
						.select()
						.from(artifact)
						.where(visible(person))
						.orderBy(desc(artifact.updatedAt))
						.limit(1_000)
						.all()
						.map(seen),
				find,
				versions: (person, id) =>
					find(person, id) === undefined
						? []
						: db
								.select({
									version: artifactVersion.version,
									type: artifactVersion.type,
									note: artifactVersion.note,
									bytes: artifactVersion.bytes,
									createdAt: artifactVersion.createdAt,
								})
								.from(artifactVersion)
								.where(eq(artifactVersion.artifactId, id))
								.orderBy(desc(artifactVersion.version))
								.all(),
				read: (person, id, version) => {
					const row = find(person, id);
					if (row === undefined) return undefined;
					const { type, content, version: number } = artifactVersion;
					const at = and(eq(artifactVersion.artifactId, id), eq(number, version ?? row.latest));
					return db.select({ type, content, version: number }).from(artifactVersion).where(at).get();
				},
				show: (person, id, visibility) =>
					changed(db.update(artifact).set({ visibility }).where(own(person, id)).run().changes > 0),
				keep: (person, id, ttlSeconds) => {
					const expiresAt = Date.now() + ttlSeconds * 1000;
					return changed(db.update(artifact).set({ ttlSeconds, expiresAt }).where(own(person, id)).run().changes > 0);
				},
				remove: (person, id) => changed(db.delete(artifact).where(own(person, id)).run().changes > 0),
				changes,
			});
		}),
	);
}
