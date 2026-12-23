// The server's settings, read from the environment once at the start (a trust boundary: every value is checked).

import { resolve } from "node:path";
import { Context, Data, Effect, Layer } from "effect";

type SettingsShape = {
	/** The API's origin: what Pis and machines connect to. */
	readonly gateway: string;
	/** The web app's origin: the only one that may frame a Pi's page. */
	readonly shell: string;
	/** What makes a tunnel origin: `<scheme>//<label>.<suffix>`, the suffix with its port. */
	readonly tunnel: { readonly scheme: "http:" | "https:"; readonly suffix: string };
	readonly listen: { readonly host: string; readonly port: number };
	readonly dataDir: string;
	/** Whether browsers reach the server over https, so its cookies are `Secure` and `__Host-`. */
	readonly secure: boolean;
	/** Sign-in with Google, for the people with these addresses: the first is the owner. */
	readonly google:
		| { readonly clientId: string; readonly clientSecret: string; readonly emails: readonly string[] }
		| undefined;
	/** The SearXNG that agents' web searches go to, if there is one. */
	readonly searxng: string | undefined;
	/** Where Pis' backups go (`undefined`: with the database), and what one person's take at most. */
	readonly backups: { readonly folder: string | undefined; readonly maxBytes: number };
	/** How long an access token lasts. */
	readonly accessSeconds: number;
};

export class Settings extends Context.Service<Settings, SettingsShape>()("openradius/platform/Settings") {
	static readonly layer = (env: Environment) =>
		Layer.effect(
			Settings,
			Effect.try({
				try: () => readSettings(env),
				catch: (error) => (error instanceof SettingsError ? error : new SettingsError({ message: String(error) })),
			}),
		);
}

export class SettingsError extends Data.TaggedError("SettingsError")<{ readonly message: string }> {}

type Environment = Readonly<Record<string, string | undefined>>;

/** The settings `env` names; throws a `SettingsError` that says which one is wrong. */
export function readSettings(env: Environment): SettingsShape {
	const gateway = origin(env, "OPENRADIUS_GATEWAY");
	const shell = origin(env, "OPENRADIUS_SHELL");
	const tunnel = wildcard(env, "OPENRADIUS_TUNNEL");
	if (new Set([new URL(gateway).protocol, new URL(shell).protocol, tunnel.scheme]).size !== 1) {
		fail("The three addresses must all use https:, or all http: on localhost");
	}
	if (new URL(gateway).host === new URL(shell).host) {
		fail("OPENRADIUS_GATEWAY and OPENRADIUS_SHELL must be different hosts");
	}
	for (const [name, value] of Object.entries({ OPENRADIUS_GATEWAY: gateway, OPENRADIUS_SHELL: shell })) {
		// They may lie beside the tunnel's names, where one wildcard certificate covers all, but not be one of them.
		const label = new URL(value).host.slice(0, -tunnel.suffix.length - 1);
		if (new URL(value).host.endsWith(`.${tunnel.suffix}`) && /^((fwd|pub|art)--.*|[0-9a-f]{32})$/.test(label)) {
			fail(`${name} must not have the form of a name under OPENRADIUS_TUNNEL`);
		}
	}
	return {
		gateway,
		shell,
		tunnel,
		listen: listen(env.OPENRADIUS_LISTEN || "127.0.0.1:8787"),
		dataDir: resolve(env.OPENRADIUS_DATA || "./data"),
		secure: tunnel.scheme === "https:",
		google: googleOf(env),
		searxng: env.OPENRADIUS_SEARXNG ? address(env.OPENRADIUS_SEARXNG, "OPENRADIUS_SEARXNG") : undefined,
		backups: {
			folder: env.OPENRADIUS_BACKUPS ? resolve(env.OPENRADIUS_BACKUPS) : undefined,
			maxBytes: positive(env.OPENRADIUS_BACKUPS_MAX_GB || "50", "OPENRADIUS_BACKUPS_MAX_GB") * 1024 ** 3,
		},
		// For the tests, which can't wait an hour for a refresh.
		accessSeconds: positive(env.OPENRADIUS_TEST_ACCESS_SECONDS || "3600", "OPENRADIUS_TEST_ACCESS_SECONDS"),
	};
}

function fail(message: string): never {
	throw new SettingsError({ message });
}

function required(env: Environment, name: string): string {
	return env[name] || fail(`${name} is not set (see .env.example)`);
}

function origin(env: Environment, name: string): string {
	const value = required(env, name).replace(/\/$/, "");
	if (!URL.canParse(value) || new URL(value).origin !== value) fail(`${name} must be an origin`);
	return allowed(new URL(value), name).origin;
}

/** Google's client and who may use it: all three, or none. */
function googleOf(env: Environment): SettingsShape["google"] {
	const { OPENRADIUS_GOOGLE_CLIENT_ID: clientId, OPENRADIUS_GOOGLE_CLIENT_SECRET: clientSecret } = env;
	const listed = env.OPENRADIUS_GOOGLE_EMAILS;
	if (!clientId && !clientSecret && !listed) return undefined;
	const emails = (listed ?? "").split(",").map((email) => email.trim().toLowerCase());
	if (!clientId || !clientSecret) fail("OPENRADIUS_GOOGLE_CLIENT_ID and OPENRADIUS_GOOGLE_CLIENT_SECRET go together");
	if (!emails.every((email) => /^[^\s@]+@[^\s@]+$/.test(email))) {
		fail("OPENRADIUS_GOOGLE_EMAILS must name who may sign in: addresses with commas between them");
	}
	return { clientId, clientSecret, emails };
}

function positive(value: string, name: string): number {
	const number = Number(value);
	if (!(number > 0 && Number.isFinite(number))) fail(`${name} must be a number above 0`);
	return number;
}

/** The address of another service of the owner's. */
function address(value: string, name: string): string {
	if (!URL.canParse(value) || !/^https?:$/.test(new URL(value).protocol)) fail(`${name} must be an http(s) address`);
	return value;
}

function wildcard(env: Environment, name: string): SettingsShape["tunnel"] {
	const [scheme, suffix = ""] = required(env, name).replace(/\/$/, "").split("//*.");
	// A sample label makes it a URL to check.
	const sample = `${scheme}//a.${suffix}`;
	if (suffix === "" || !URL.canParse(sample) || new URL(sample).origin !== sample) {
		fail(`${name} must be a wildcard origin such as https://*.tun.example.com`);
	}
	return { scheme: allowed(new URL(sample), name).protocol === "https:" ? "https:" : "http:", suffix };
}

/** `url` when tokens may cross to it: over https, or to this machine. */
function allowed(url: URL, name: string): URL {
	const loopback = /^(localhost|.+\.localhost|\[::1\]|127\.\d+\.\d+\.\d+)$/.test(url.hostname);
	if (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) {
		fail(`${name} must use https: (http: only on localhost)`);
	}
	return url;
}

function listen(value: string): SettingsShape["listen"] {
	const match = /^(\[[0-9a-f:.]+\]|[^:\s]+):(\d{1,5})$/i.exec(value);
	const port = Number(match?.[2]);
	if (match === null || port === 0 || port > 65_535) fail("OPENRADIUS_LISTEN must be <address>:<port>");
	return { host: match[1]!.replace(/^\[|\]$/g, ""), port };
}
