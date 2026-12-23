import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Tokens } from "../../src/domains/tokens/index.ts";
import { accessToken, refreshToken } from "../../src/domains/tokens/schema.ts";
import { Database } from "../../src/platform/database.ts";
import { hashOf } from "../../src/platform/random.ts";
import { type App, startApp } from "../support/app.ts";

let app: App;
let ann: string;

beforeAll(async () => {
	app = await startApp();
	ann = app.person("ann");
});

afterAll(() => app.stop());

const refresh = (token: string) => app.get(Tokens).refresh("pi-gateway", token);
const bearer = (token: string) => app.get(Tokens).bearer(token);

describe("refresh tokens", () => {
	it("are exchanged for new ones", () => {
		const first = app.tokens(ann);
		const second = refresh(first.refresh)!;
		expect(bearer(second.access)?.person).toBe(ann);
		expect(refresh(second.refresh)).toBeDefined();
	});

	it("are answered a few times at most: asked more often, their sign-in ends", () => {
		const first = app.tokens(ann);
		const answers = Array.from({ length: 10 }, () => refresh(first.refresh));
		expect(answers.every((answer) => answer !== undefined)).toBe(true);
		expect(refresh(first.refresh)).toBeUndefined();
		expect(bearer(answers.at(-1)!.access)).toBeUndefined();
	});

	it("are not kept without end once they were exchanged", () => {
		let { refresh: token, grant } = app.tokens(ann);
		for (let more = 0; more < 130; more++) token = refresh(token)!.refresh;
		const kept = app.get(Database).select().from(refreshToken).where(eq(refreshToken.grantId, grant)).all();
		expect(kept.length).toBeLessThan(110);
		expect(refresh(token)).toBeDefined();
	});

	it("are answered again also after a long time off", () => {
		const first = app.tokens(ann);
		const long = { createdAt: Date.now() - 90 * 24 * 60 * 60_000 };
		app
			.get(Database)
			.update(refreshToken)
			.set(long)
			.where(eq(refreshToken.hash, hashOf(first.refresh)))
			.run();
		expect(refresh(first.refresh)).toBeDefined();
		expect(refresh(first.refresh)).toBeDefined();
	});

	it("are answered again when the answer was lost", () => {
		const first = app.tokens(ann);
		const lost = refresh(first.refresh)!;
		const again = refresh(first.refresh)!;
		expect(bearer(again.access)).toBeDefined();
		// Its client went on with the second answer: the first is void.
		expect(bearer(lost.access)).toBeUndefined();
	});

	it("end their sign-in when they come back after their successor was used, and no other", () => {
		const other = app.tokens(ann);
		const first = app.tokens(ann);
		const second = refresh(first.refresh)!;
		expect(bearer(second.access)).toBeDefined();
		expect(refresh(first.refresh)).toBeUndefined();
		expect(bearer(second.access)).toBeUndefined();
		expect(refresh(second.refresh)).toBeUndefined();
		expect(bearer(other.access)).toBeDefined();
	});

	it("work only for the client they were given to", () => {
		const first = app.tokens(ann);
		expect(app.get(Tokens).refresh("pi-env", first.refresh)).toBeUndefined();
		expect(refresh(first.refresh)).toBeDefined();
	});
});

describe("ending a sign-in by one of its tokens", () => {
	const end = (token: string) => app.get(Tokens).revokeByToken("pi-gateway", token);

	it("takes a token that still opens something", () => {
		for (const kind of ["access", "refresh"] as const) {
			const first = app.tokens(ann);
			end(first[kind]);
			expect(bearer(first.access)).toBeUndefined();
		}
	});

	it("takes no old one", () => {
		const first = app.tokens(ann);
		const second = refresh(first.refresh)!;
		expect(bearer(second.access)).toBeDefined();
		const past = { expiresAt: Date.now() - 1 };
		app
			.get(Database)
			.update(accessToken)
			.set(past)
			.where(eq(accessToken.hash, hashOf(first.access)))
			.run();
		end(first.access);
		end(first.refresh);
		expect(bearer(second.access)).toBeDefined();
	});
});

describe("access tokens", () => {
	it("end", () => {
		const { access } = app.tokens(ann);
		const db = app.get(Database);
		db.update(accessToken)
			.set({ expiresAt: Date.now() - 1 })
			.where(eq(accessToken.hash, hashOf(access)))
			.run();
		expect(bearer(access)).toBeUndefined();
	});

	it("are not in the database as they are", () => {
		const { access, refresh: token } = app.tokens(ann);
		const rows = JSON.stringify(app.get(Database).select().from(accessToken).all());
		expect(rows).not.toContain(access);
		expect(rows).not.toContain(token);
	});
});

describe("the OAuth endpoints", () => {
	const post = (path: string, form: Record<string, string>) =>
		fetch(`${app.gateway}${path}`, { method: "POST", body: new URLSearchParams(form) });

	it("revoke a sign-in by either of its tokens", async () => {
		for (const kind of ["access", "refresh"] as const) {
			const tokens = app.tokens(ann);
			const answer = await post("/v1/oauth/revoke", { client_id: "pi-gateway", token: tokens[kind] });
			expect(answer.status).toBe(200);
			expect(bearer(tokens.access)).toBeUndefined();
		}
	});

	it("refuse a client or a scope that is none of theirs", async () => {
		const unknown = await post("/v1/oauth/device", { client_id: "someone", scope: "gateway" });
		expect(await unknown.json()).toMatchObject({ error: "invalid_client" });
		const wide = await post("/v1/oauth/device", { client_id: "pi-gateway", scope: "gateway admin" });
		expect(await wide.json()).toMatchObject({ error: "invalid_scope" });
	});

	it("say a device code is still waiting", async () => {
		const started = (await (
			await post("/v1/oauth/device", { client_id: "pi-gateway", scope: "gateway offline_access" })
		).json()) as { device_code: string; user_code: string };
		expect(started.user_code).toMatch(/^[A-Z]{4}-[A-Z]{4}$/);
		const polled = await post("/v1/oauth/token", {
			grant_type: "urn:ietf:params:oauth:grant-type:device_code",
			client_id: "pi-gateway",
			device_code: started.device_code,
		});
		expect(polled.status).toBe(400);
		expect(await polled.json()).toMatchObject({ error: "authorization_pending" });
	});

	it("refuse a request without a bearer", async () => {
		for (const path of ["/v1/context", "/v1/pi/servers?kind=pi"]) {
			expect((await fetch(`${app.gateway}${path}`)).status).toBe(401);
		}
	});
});
