// Who the people of this server are. Better Auth signs them in (`auth.ts`); this is what the other domains ask.

import { and, eq, like, lt } from "drizzle-orm";
import { Context, Effect, Layer } from "effect";
import { Changes, tellAll } from "../../platform/changes.ts";
import { Database } from "../../platform/database.ts";
import { newId, newSecret } from "../../platform/random.ts";
import { Settings } from "../../platform/settings.ts";
import { type Auth, makeAuth } from "./auth.ts";
import { installation, session, user, verification } from "./schema.ts";
import { LINK_PREFIX, linkIdentifier, type NewAccount } from "./sign-in-link.ts";

/** Someone with an account. */
export type Person = { readonly id: string; readonly name: string; readonly owner: boolean };

/** This server's one organization. */
export type Organization = { readonly id: string; readonly name: string };

/** A browser's sign-in: whose, and which session it is. */
export type SignedIn = { readonly person: Person; readonly session: string };

type AccountsShape = {
	readonly auth: Auth;
	readonly organization: Organization;
	/** Whether links make accounts here: not where a list says who may have one. */
	readonly byLink: boolean;
	/** Who sent `headers` (its session cookie), if they are signed in. */
	readonly signedIn: (headers: Headers) => Effect.Effect<SignedIn | undefined>;
	readonly person: (id: string) => Person | undefined;
	readonly people: () => readonly Person[];
	/**
	 * A one-time link that signs `person` in on another device; for the owner's account, made if there is none yet,
	 * when left out.
	 */
	readonly signInLink: (person?: string) => string;
	/** A one-time link that makes a new person's account. */
	readonly memberLink: () => string;
	/** Removes `person`'s account with all that is theirs. The owner's stays. */
	readonly remove: (person: string) => void;
	/** Calls `listener` with each person about to be removed. */
	readonly onRemove: (listener: (person: string) => void) => void;
	/** Told when an account was made or removed. */
	readonly changes: Changes;
	/** Calls `listener` with each session that ends. */
	readonly onSessionEnd: (listener: (session: string) => void) => void;
	/** Whether `session` still stands. */
	readonly sessionStands: (session: string) => boolean;
};

/** How long a one-time link works. */
const LINK_MS = 30 * 60_000;

export class Accounts extends Context.Service<Accounts, AccountsShape>()("openradius/accounts/Accounts") {
	static readonly layer = Layer.effect(
		Accounts,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const db = yield* Database;
			const changes = new Changes();
			const sessionListeners: ((session: string) => void)[] = [];
			const removeListeners: ((person: string) => void)[] = [];
			const link = (value: string) => {
				const token = newSecret();
				const at = new Date();
				db.delete(verification).where(lt(verification.expiresAt, at)).run();
				// A person has one link at a time: making another ends the one before. New people's are each someone else's.
				if (value !== ("new-member" satisfies NewAccount)) {
					const same = and(eq(verification.value, value), like(verification.identifier, `${LINK_PREFIX}%`));
					db.delete(verification).where(same).run();
				}
				db.insert(verification)
					.values({
						id: newId("lnk"),
						identifier: linkIdentifier(token),
						value,
						expiresAt: new Date(at.getTime() + LINK_MS),
						createdAt: at,
						updatedAt: at,
					})
					.run();
				return `${settings.shell}/link#${token}`;
			};

			db.insert(installation)
				.values({ id: 1, organization: newId("org"), organizationName: "Home", secret: newSecret() })
				.onConflictDoNothing()
				.run();
			const { organization, organizationName, secret } = db.select().from(installation).get()!;
			/** Whether links make accounts: with a list of who may have one, only that list does. */
			const byLink = settings.google === undefined;
			const ownerId = () => db.select({ owner: installation.owner }).from(installation).get()?.owner ?? undefined;
			const asPerson = ({ id, name }: { id: string; name: string }): Person => ({ id, name, owner: id === ownerId() });

			const auth = makeAuth({
				settings,
				database: db,
				secret,
				makeAccount: (kind, name) => {
					if (!byLink || (kind === "new-owner" && ownerId() !== undefined)) return undefined;
					const id = newId("usr");
					const at = new Date();
					db.transaction((tx) => {
						// Better Auth wants an email; nobody is asked for one, and nothing is ever sent.
						const email = `${id}@openradius.invalid`;
						tx.insert(user).values({ id, name, email, createdAt: at, updatedAt: at }).run();
						if (kind === "new-owner") tx.update(installation).set({ owner: id }).run();
					});
					changes.tell();
					return id;
				},
				accountMade: (id, email) => {
					if (ownerId() === undefined && email === settings.google?.emails[0]) {
						db.update(installation).set({ owner: id }).run();
					}
					changes.tell();
				},
				sessionEnded: (ended) => {
					tellAll(sessionListeners, ended);
				},
			});

			return Accounts.of({
				auth,
				organization: { id: organization, name: organizationName },
				signedIn: Effect.fnUntraced(function* (headers) {
					const found = yield* Effect.promise(() => auth.api.getSession({ headers }));
					if (found === null) return undefined;
					return { person: asPerson(found.user), session: found.session.id };
				}),
				person: (id) => {
					const found = db.select().from(user).where(eq(user.id, id)).get();
					return found && asPerson(found);
				},
				people: () => db.select().from(user).orderBy(user.createdAt).all().map(asPerson),
				byLink,
				signInLink: (person = ownerId()) => {
					// Google makes the owner's account.
					if (person === undefined && !byLink) return settings.shell;
					return link(person ?? ("new-owner" satisfies NewAccount));
				},
				memberLink: () => link("new-member" satisfies NewAccount),
				remove: (person) => {
					// Listeners get ids that are accounts', never whatever was asked: some name files by them.
					const known = db.select({ id: user.id }).from(user).where(eq(user.id, person)).get();
					if (known === undefined || person === ownerId()) return;
					tellAll(removeListeners, person);
					const sessions = db.select({ id: session.id }).from(session).where(eq(session.userId, person)).all();
					db.delete(user).where(eq(user.id, person)).run();
					for (const { id } of sessions) tellAll(sessionListeners, id);
					changes.tell();
				},
				onRemove: (listener) => void removeListeners.push(listener),
				changes,
				onSessionEnd: (listener) => void sessionListeners.push(listener),
				sessionStands: (id) => {
					const found = db.select({ until: session.expiresAt }).from(session).where(eq(session.id, id)).get();
					return found !== undefined && found.until > new Date();
				},
			});
		}),
	);
}
