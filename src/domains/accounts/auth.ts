// Better Auth as this server uses it: passkeys and one-time links only (no passwords, no email), sessions in the
// database, cookies the relayed pages' origins can neither read nor replace.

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
	/** Told when a session ended (signed out, revoked). */
	readonly sessionEnded: (session: string) => void;
};

export function makeAuth({ settings, database, secret, makeAccount, sessionEnded }: AuthOptions) {
	const { shell, secure } = settings;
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
		databaseHooks: { session: { delete: { after: async ({ id }) => sessionEnded(id) } } },
		rateLimit: { enabled: true, window: 60, max: 100 },
		telemetry: { enabled: false },
		advanced: {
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

export type Auth = ReturnType<typeof makeAuth>;
