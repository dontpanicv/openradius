// Signing in with Google, where only listed addresses may: against this server whole, with Google's token endpoint
// played by the test.

import { afterAll, afterEach, beforeAll, expect, it, vi } from "vitest";
import { Accounts } from "../../src/domains/accounts/index.ts";
import { account } from "../../src/domains/accounts/schema.ts";
import { Database } from "../../src/platform/database.ts";
import { type App, startApp } from "../support/app.ts";
import { bodyOf, send } from "../support/http.ts";

const GOOGLE = {
	OPENRADIUS_GOOGLE_CLIENT_ID: "client",
	OPENRADIUS_GOOGLE_CLIENT_SECRET: "not-a-real-one",
	OPENRADIUS_GOOGLE_EMAILS: "Ann@example.com, ben@example.com",
};

let app: App;

beforeAll(async () => {
	app = await startApp(GOOGLE);
});

afterEach(() => vi.unstubAllGlobals());
afterAll(() => app.stop());

type Profile = {
	readonly sub: string;
	readonly email: string;
	readonly email_verified: boolean;
	readonly name: string;
};

const profile = (name: string, more: Partial<Profile> = {}): Profile => ({
	sub: `google-${name}`,
	email: `${name}@example.com`,
	email_verified: true,
	name,
	...more,
});

/** Better Auth takes a few sign-ins from one address at a time: each here is from another. */
let visitors = 0;
const from = () => ({ "x-forwarded-for": `192.0.2.${++visitors}` });

const post = (at: App, path: string, body: object, headers: Record<string, string> = {}) =>
	send(at, at.shell, {
		method: "POST",
		path: `/api/auth${path}`,
		headers: { "content-type": "application/json", origin: at.shell, ...from(), ...headers },
		body: Buffer.from(JSON.stringify(body)),
	});

const cookiesOf = (headers: { "set-cookie"?: string[] | undefined }) =>
	(headers["set-cookie"] ?? []).map((cookie) => cookie.split(";")[0]).join("; ");

/** Goes through Google as `who`: where the browser ends up, with which cookies. */
async function signIn(who: Profile, sent: (url: URL) => void = () => {}) {
	const real = globalThis.fetch;
	const part = (value: object) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const idToken = `${part({ alg: "RS256", kid: "1" })}.${part({ iss: "https://accounts.google.com", aud: "client", ...who })}.x`;
	vi.stubGlobal("fetch", async (input: string | URL | Request, init?: RequestInit) => {
		const url = String(input instanceof Request ? input.url : input);
		if (!url.startsWith("https://oauth2.googleapis.com/token")) return real(input, init);
		return Response.json({ access_token: "google-access", id_token: idToken, token_type: "Bearer", expires_in: 3600 });
	});
	const back = `${app.shell}/device?code=AB`;
	const started = await post(app, "/sign-in/social", { provider: "google", callbackURL: back, errorCallbackURL: back });
	const { url } = JSON.parse(String(await bodyOf(started))) as { url: string };
	sent(new URL(url));
	const state = new URL(url).searchParams.get("state")!;
	const returned = await send(app, app.shell, {
		path: `/api/auth/callback/google?${new URLSearchParams({ state, code: "code" })}`,
		headers: { cookie: cookiesOf(started.headers), "sec-fetch-site": "cross-site", ...from() },
	});
	return { to: String(returned.headers.location), cookie: cookiesOf(returned.headers) };
}

const people = () =>
	app
		.get(Accounts)
		.people()
		.map(({ name, owner }) => ({ name, owner }));

it("only a listed and verified address gets an account", async () => {
	for (const stranger of [
		profile("eve"),
		profile("ann", { email_verified: false }),
		profile("ann", { email: "ann@example.com.evil.example" }),
		profile("ann", { email: "ann+x@example.com" }),
	]) {
		const { to, cookie } = await signIn(stranger);
		expect(new URL(to).searchParams.get("error")).toBe("not_listed");
		expect(cookie).not.toContain("openradius.session");
	}
	expect(people()).toEqual([]);
});

it("the first on the list owns the server, whoever comes first", async () => {
	await signIn(profile("ben"));
	expect(people()).toEqual([{ name: "ben", owner: false }]);
	const { to, cookie } = await signIn(profile("ann", { email: "ANN@example.com" }), (url) => {
		expect(url.origin).toBe("https://accounts.google.com");
		expect(url.searchParams.get("redirect_uri")).toBe(`${app.shell}/api/auth/callback/google`);
		expect(url.searchParams.get("scope")?.split(" ").sort()).toEqual(["email", "openid", "profile"]);
		expect(url.searchParams.has("include_granted_scopes")).toBe(false);
	});
	expect(to).toBe(`${app.shell}/device?code=AB`);
	expect(cookie).toContain("openradius.session");
	expect(people()).toContainEqual({ name: "ann", owner: true });
	await signIn(profile("ann"));
	expect(people()).toHaveLength(2);
	expect(app.get(Accounts).people()[0]?.id).toMatch(/^usr_[0-9a-f]{24}$/);
	// Nothing that opens anything at Google stays here.
	expect(JSON.stringify(app.get(Database).select().from(account).all())).not.toContain("google-access");
});

it("someone whose address at Google is no longer a listed one is refused", async () => {
	const { to, cookie } = await signIn(profile("ben", { email: "ben@elsewhere.example" }));
	expect(new URL(to).searchParams.get("error")).toBe("not_listed");
	expect(cookie).not.toContain("openradius.session");
});

it("no link makes an account, and the owner's still signs them in", async () => {
	const accounts = app.get(Accounts);
	const redeem = (link: string) => post(app, "/sign-in-link/redeem", { token: link.split("#")[1], name: "Eve" });
	expect((await redeem(accounts.memberLink())).statusCode).toBe(404);
	expect((await redeem(accounts.signInLink())).statusCode).toBe(200);
	expect(people()).toHaveLength(2);
});

it("other ways of Better Auth's to make an account are closed, with Google and without", async () => {
	const plain = await startApp();
	for (const at of [app, plain]) {
		const body = { email: "eve@example.com", password: "long enough", name: "Eve" };
		expect((await post(at, "/sign-up/email", body)).statusCode).toBeGreaterThanOrEqual(400);
	}
	const social = await post(plain, "/sign-in/social", { provider: "google", callbackURL: plain.shell });
	expect(social.statusCode).toBeGreaterThanOrEqual(400);
	await plain.stop();
});

it("the settings are taken whole or not at all", async () => {
	const { OPENRADIUS_GOOGLE_EMAILS: _emails, ...open } = GOOGLE;
	await expect(startApp(open)).rejects.toThrow("OPENRADIUS_GOOGLE_EMAILS");
	await expect(startApp({ OPENRADIUS_GOOGLE_EMAILS: "ann@example.com" })).rejects.toThrow("go together");
});
