// The Pis and machines this server knows: whose they are, whom they let in, whether they are here now.
//
// Radius forgets a Pi that was offline for 30 days. Here it stays until its owner removes it, since forgetting it would
// change its address and end its invite links; a limit per person keeps the list bounded instead.

import { and, count, eq, or } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";
import { Changes } from "../../platform/changes.ts";
import { Database } from "../../platform/database.ts";
import { randomHex } from "../../platform/random.ts";
import { Tokens } from "../tokens/index.ts";
import { server, serverAdmission, serverUser } from "./schema.ts";

export type ServerRow = typeof server.$inferSelect;

/** A server as someone sees it: another person's when `shared`. */
export type Listed = ServerRow & { readonly shared: boolean; readonly online: boolean };

/** What a host says of itself as it connects. */
export type Arrival = {
	readonly id: string;
	readonly kind: ServerRow["kind"];
	readonly person: string;
	readonly grant: string;
	/** Its name (`undefined`: the one it has stays). */
	readonly name: string | undefined;
};

/** The most servers one person has. */
const SERVERS_MAX = 200;

type DirectoryShape = {
	/** Registers a host that connects, or finds it; why not when it may not have that id. */
	readonly arrive: (arrival: Arrival) => ServerRow | "taken" | "too-many";
	/** Says whether a server is here now. */
	readonly present: (id: string, online: boolean) => void;
	readonly isOnline: (id: string) => boolean;
	readonly byId: (id: string) => ServerRow | undefined;
	readonly byLabel: (label: string) => ServerRow | undefined;
	/** The server whose join links start with `handle`. */
	readonly byHandle: (handle: string) => ServerRow | undefined;
	/** The servers `person` may open: their own first. */
	readonly listFor: (person: string) => readonly Listed[];
	readonly mayOpen: (person: string, row: ServerRow) => boolean;
	readonly rename: (id: string, name: string) => void;
	/** Replaces whom server `id` lets in besides its owner: people with an account, and guests by their admissions. */
	readonly report: (id: string, people: readonly string[], admissions: readonly string[]) => void;
	/** Whether server `id`'s last report lets admission `admission` in. */
	readonly admits: (id: string, admission: string) => boolean;
	/** Forgets server `id` and signs it out. */
	readonly remove: (id: string) => void;
	/** Told at every change of a server, of whom it lets in, or of its presence. */
	readonly changes: Changes;
};

export class Directory extends Context.Service<Directory, DirectoryShape>()("openradius/directory/Directory") {
	static readonly layer = Layer.effect(
		Directory,
		Effect.gen(function* () {
			const db = yield* Database;
			const tokens = yield* Tokens;
			const changes = new Changes();
			const online = new Set<string>();

			const byId = (id: string) => db.select().from(server).where(eq(server.id, id)).get();
			const mayOpen = (person: string, row: ServerRow) =>
				row.userId === person ||
				db
					.select()
					.from(serverUser)
					.where(and(eq(serverUser.serverId, row.id), eq(serverUser.userId, person)))
					.get() !== undefined;

			// A machine lives as long as its sign-in: `pi-env uninstall` ends that, and expects to be gone from the list. A
			// Pi stays: it signs in again under the same id.
			tokens.onRevoke((grant) => {
				const ended = and(eq(server.grantId, grant), eq(server.kind, "env"));
				if (db.delete(server).where(ended).run().changes > 0) changes.tell();
			});

			return Directory.of({
				arrive: ({ id, kind, person, grant, name }) => {
					const now = Date.now();
					const known = byId(id);
					if (known !== undefined) {
						if (known.userId !== person || known.kind !== kind) return "taken";
						const changed = { grantId: grant, seenAt: now, ...(name === undefined ? {} : { name }) };
						db.update(server).set(changed).where(eq(server.id, id)).run();
						return { ...known, ...changed };
					}
					const owned = db.select({ of: count() }).from(server).where(eq(server.userId, person)).get();
					if ((owned?.of ?? 0) >= SERVERS_MAX) return "too-many";
					const row: ServerRow = {
						id,
						kind,
						userId: person,
						label: randomHex(16),
						handle: randomHex(8),
						name: name ?? (kind === "pi" ? "Pi" : "Machine"),
						grantId: grant,
						createdAt: now,
						seenAt: now,
					};
					db.insert(server).values(row).run();
					return row;
				},
				present: (id, here) => {
					if (here) online.add(id);
					else online.delete(id);
					db.update(server).set({ seenAt: Date.now() }).where(eq(server.id, id)).run();
					changes.tell();
				},
				isOnline: (id) => online.has(id),
				byId,
				byLabel: (label) => db.select().from(server).where(eq(server.label, label)).get(),
				byHandle: (handle) => db.select().from(server).where(eq(server.handle, handle)).get(),
				listFor: (person) =>
					db
						.selectDistinct({ server })
						.from(server)
						.leftJoin(serverUser, eq(serverUser.serverId, server.id))
						.where(or(eq(server.userId, person), eq(serverUser.userId, person)))
						.orderBy(server.createdAt)
						.all()
						.map(({ server: row }) => ({ ...row, shared: row.userId !== person, online: online.has(row.id) }))
						.sort((a, b) => Number(a.shared) - Number(b.shared)),
				mayOpen,
				rename: (id, name) => {
					db.update(server).set({ name }).where(eq(server.id, id)).run();
					changes.tell();
				},
				report: (id, people, admissions) => {
					db.transaction((tx) => {
						tx.delete(serverUser).where(eq(serverUser.serverId, id)).run();
						for (const userId of new Set(people)) tx.insert(serverUser).values({ serverId: id, userId }).run();
						tx.delete(serverAdmission).where(eq(serverAdmission.serverId, id)).run();
						for (const admission of new Set(admissions)) {
							tx.insert(serverAdmission).values({ serverId: id, admission }).run();
						}
					});
					changes.tell();
				},
				admits: (id, admission) =>
					db
						.select()
						.from(serverAdmission)
						.where(and(eq(serverAdmission.serverId, id), eq(serverAdmission.admission, admission)))
						.get() !== undefined,
				remove: (id) => {
					const row = byId(id);
					if (row === undefined) return;
					db.delete(server).where(eq(server.id, id)).run();
					tokens.revoke(row.grantId);
					changes.tell();
				},
				changes,
			});
		}),
	);
}
