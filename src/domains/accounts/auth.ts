import { newId } from "../../platform/random.ts";
// Better Auth as this server uses it: passkeys, one-time links and, where it is set up, Google (no passwords, no mail).
// Sessions are in the database, in cookies the relayed pages' origins can neither read nor replace.

import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import type { Settings } from "../../platform/settings.ts";
import * as schema from "./schema.ts";
import { type SignInLinkOptions, signInLink } from "./sign-in-link.ts";

/** Where Better Auth's routes are on the shell. */
export const AUTH_PATH = "/api/auth";

/** The header the front door names the caller's address in, replacing any a caller sent. */
export const ADDRESS_HEADER = "x-openradius-address";

const DAY = 24 * 60 * 60;

export type AuthOptions = SignInLinkOptions & {
	readonly settings: Settings["Service"];
	readonly database: NodeSQLiteDatabase;
	readonly secret: string;
	/** Told of an account Google's sign-in made, for the verified address `email`. */
	readonly accountMade: (id: string, email: string) => void;
	/** Told when a session ended (signed out, revoked). */
	readonly sessionEnded: (session: string) => void;
};

export function makeAuth({ settings, database, secret, makeAccount, accountMade, sessionEnded }: AuthOptions) {
	const { shell, secure, google } = settings;
	// A page on a tunnel host can set cookies for the parent domain. `__Host-` ones it can't: the browser takes those
	// from this very host only. Better Auth's own secure prefix would come before it, so it is off.
	const prefix = secure ? "__Host-openradius" : "openradius";
	const cookie = (name: string) => ({ name: `${prefix}.${name}` });
	return betterAuth({
		appName: "OpenRadius",
		baseURL: shell,
		basePath: AUTH_PATH,
		secret,
		trustedOrigins: [shell],
		database: drizzleAdapter(database, { provider: "sqlite", schema }),
		session: { expiresIn: 60 * DAY, updateAge: DAY },
		...(google === undefined
			? {}
			: {
					socialProviders: {
						// Who they are, and nothing else: not what other apps with this client were allowed.
						google: { ...google, includeGrantedScopes: false, prompt: "select_account" as const },
					},
				}),
		user: {
			// Asked before Google makes an account and at each sign-in with it.
			validateUserInfo: ({ user }) => {
				const listed = google?.emails.includes(user.email?.toLowerCase() ?? "") === true;
				return listed && user.emailVerified === true ? undefined : { error: NOT_LISTED };
			},
		},
		databaseHooks: {
			user: { create: { after: async ({ id, email }) => accountMade(id, email) } },
			// Google's tokens open nothing this server needs, so none are kept.
			account: { create: { before: withoutTokens }, update: { before: withoutTokens } },
			session: { delete: { after: async ({ id }) => sessionEnded(id) } },
		},
		rateLimit: { enabled: true, window: 60, max: 100 },
		telemetry: { enabled: false },
		advanced: {
			// A person's id has the form of those `makeAccount` gives.
			database: { generateId: ({ model }) => newId(model === "user" ? "usr" : model.slice(0, 3)) },
			useSecureCookies: false,
			cookiePrefix: prefix,
			cookies: { session_token: cookie("session") },
			defaultCookieAttributes: { secure, httpOnly: true, sameSite: "lax", path: "/" },
			ipAddress: { ipAddressHeaders: [ADDRESS_HEADER] },
		},
		plugins: [
			passkey({
				rpID: new URL(shell).hostname,
				rpName: "OpenRadius",
				origin: shell,
				authenticatorSelection: { residentKey: "required", userVerification: "required" },
			}),
			signInLink({ makeAccount }),
		],
	});
}

/** What the sign-in page is told of someone whose address is not on the list. */
export const NOT_LISTED = "not_listed";

async function withoutTokens<T extends object>(account: T) {
	return { data: { ...account, accessToken: null, refreshToken: null, idToken: null } };
}

export type Auth = ReturnType<typeof makeAuth>;
