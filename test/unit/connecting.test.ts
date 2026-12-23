// The ways a Pi or a machine signs in.

import { randomUUID } from "node:crypto";
import { Effect } from "effect";
import { afterAll, beforeAll, expect, it, vi } from "vitest";
import { SignIns } from "../../src/domains/connecting/index.ts";
import { Tokens } from "../../src/domains/tokens/index.ts";
import { type App, startApp } from "../support/app.ts";

let app: App;
let ann: string;

beforeAll(async () => {
	app = await startApp();
	ann = app.person("ann");
});

afterAll(() => app.stop());

const request = {
	responseType: "code",
	clientId: "pi-gateway",
	scope: "gateway offline_access",
	redirectUri: "http://127.0.0.1:5000/back",
	state: "s",
	challenge: "c".repeat(43),
	challengeMethod: "S256",
};

it("only a Pi signs in by browser, and names what it is for", () => {
	const signIns = app.get(SignIns);
	expect(signIns.check(request)).toBe(true);
	const machine = { ...request, clientId: "pi-env", scope: "host offline_access" };
	expect(signIns.check(machine)).toBe(false);
	expect(signIns.decide(machine, ann, true)).toBeUndefined();
	expect(signIns.check({ ...request, scope: "offline_access" })).toBe(false);
	expect(signIns.check({ ...request, scope: "gateway host" })).toBe(false);
});

it("a code for a machine ends with the Pi that asked for it", async () => {
	const signIns = app.get(SignIns);
	const { grant } = app.tokens(ann);
	const [one, other] = [signIns.enroll(ann, undefined, grant), signIns.enroll(ann, undefined, grant)];
	const redeem = (code: string) => Effect.runPromiseExit(signIns.redeemEnrollment(code, randomUUID()));
	expect((await redeem(one.code))._tag).toBe("Success");
	app.get(Tokens).revoke(grant);
	expect((await redeem(other.code))._tag).toBe("Failure");
});

it("a code for a machine is good for another try, and no longer than it was", async () => {
	const signIns = app.get(SignIns);
	const { code } = signIns.enroll(ann);
	const redeem = (server: string) => Effect.runPromiseExit(signIns.redeemEnrollment(code, server));
	const start = Date.now();
	const clock = vi.spyOn(Date, "now");
	clock.mockReturnValue(start + 50 * 60_000);
	expect((await redeem("no id"))._tag).toBe("Failure");
	clock.mockReturnValue(start + 70 * 60_000);
	expect((await redeem(randomUUID()))._tag).toBe("Failure");
	clock.mockRestore();
});
