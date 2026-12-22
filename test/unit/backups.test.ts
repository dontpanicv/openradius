// The routes Pis back up through: the rules of a session's history, whose it is, and how much fits.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readdirSync } from "node:fs";
import { request as httpRequest } from "node:http";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { Accounts } from "../../src/domains/accounts/index.ts";
import { type App, connected, startApp } from "../support/app.ts";
import { bodyOf, type RawRequest, send } from "../support/http.ts";
import { eventually } from "../support/processes.ts";

let app: App;
let ann: string;
let ben: string;

beforeAll(async () => {
	// A thousandth of a gigabyte for each person.
	app = await startApp({ OPENRADIUS_BACKUPS_MAX_GB: "0.001" });
	ann = app.person("ann");
	ben = app.person("ben");
});

afterAll(() => app.stop());

/** The calls of a Pi `device` of `person`'s about its sessions. */
function pi(person: string, device: string = randomUUID()) {
	const token = app.tokens(person).access;
	const call = async (path: string, raw: RawRequest = {}) => {
		const headers = { authorization: `Bearer ${token}`, "pi-sync-protocol": "1", ...raw.headers };
		const response = await send(app, app.gateway, {
			...raw,
			path: `/v1/servers/${device}/sync/sessions${path}`,
			headers: raw.body === undefined ? headers : { "content-length": String(raw.body.byteLength), ...headers },
		});
		const body = await bodyOf(response);
		return { status: response.statusCode, body, json: () => JSON.parse(String(body)) as unknown };
	};
	const put = (session: string, after: number, to: number, body: Buffer | string = "x", more = "") =>
		call(`/${session}/batches/${after}?to=${to}${more}`, { method: "PUT", body: Buffer.from(body) });
	return { device, call, put };
}

describe("a session's backup", () => {
	it("grows at its end only, and says who has a place that is taken", async () => {
		const [one, other] = [pi(ann), pi(ann)];
		expect((await one.call("/s1")).status).toBe(404);
		expect((await one.call("/s1/meta")).status).toBe(404);
		expect((await one.put("s1", 0, 4, "first", "&archive=1")).status).toBe(201);
		const taken = await other.put("s1", 0, 3);
		expect(taken).toMatchObject({ status: 409 });
		expect(taken.json()).toMatchObject({ error: { code: "slot_taken", details: { to: 4, device: one.device } } });
		const gap = await other.put("s1", 6, 8);
		expect(gap.status).toBe(409);
		expect(gap.json()).toMatchObject({ error: { code: "not_head", details: { head: 4 } } });
		expect((await other.put("s1", 4, 9, "second")).status).toBe(201);
		expect((await one.call("/s1")).json()).toEqual({
			batches: [
				{ after: 0, to: 4, device: one.device, archive: true },
				{ after: 4, to: 9, device: other.device },
			],
			snapshots: [],
		});
		expect(String((await other.call("/s1/batches/0")).body)).toBe("first");
		expect((await other.call("/s1/batches/2")).status).toBe(404);
		expect((await other.call("/s1/snapshots/4")).status).toBe(404);
	});

	it("has a description, is listed, and is deleted", async () => {
		const mine = pi(ann);
		await mine.put("s2", 0, 1);
		const meta = Buffer.from(JSON.stringify({ title: "Two" }));
		expect((await mine.call("/s2/meta", { method: "PUT", body: meta })).status).toBe(204);
		expect((await mine.call("/s2/meta")).json()).toEqual({ title: "Two" });
		const listed = (await mine.call("?cursor=0&limit=100")).json() as { sessions: { id: string }[] };
		expect(listed).toMatchObject({ cursor: 0, more: false });
		expect(listed.sessions.find(({ id }) => id === "s2")).toMatchObject({
			head: 1,
			headDevice: mine.device,
			meta: { title: "Two" },
		});
		expect((await mine.call("/s2", { method: "DELETE" })).status).toBe(204);
		expect((await mine.call("/s2", { method: "DELETE" })).status).toBe(204);
		expect((await mine.call("/s2")).status).toBe(404);
	});

	it("is its person's alone, and stays in their folder", async () => {
		const [mine, theirs] = [pi(ann), pi(ben)];
		await mine.put("secret", 0, 1, "private");
		expect((await theirs.call("/secret")).status).toBe(404);
		expect((await theirs.call("/secret/batches/0")).status).toBe(404);
		expect((await theirs.call("")).json()).toMatchObject({ sessions: [] });
		// Nobody writes as another person's Pi.
		await connected(app, app.tokens(ann).access, { server: mine.device });
		expect((await pi(ben, mine.device).put("s", 0, 1)).status).toBe(404);
		for (const session of ["..", "..%2f..%2fx", "a%2fb", ".hidden", "%00", "x".repeat(201)]) {
			expect((await mine.put(session, 0, 1)).status).toBeGreaterThanOrEqual(400);
		}
		expect((await pi(ann, "not-an-id").put("s", 0, 1)).status).toBe(400);
		for (const range of [
			["5", "5"],
			["-1", "3"],
			["0", "x"],
		] as const) {
			expect((await mine.call(`/s/batches/${range[0]}?to=${range[1]}`, { method: "PUT" })).status).toBe(400);
		}
	});

	it("refuses rules it doesn't know, and who isn't a Pi", async () => {
		const mine = pi(ann);
		const old = await mine.call("/s1", { headers: { "pi-sync-protocol": "0" } });
		expect(old.status).toBe(409);
		expect(old.json()).toMatchObject({ error: { code: "protocol_too_old" } });
		expect((await mine.call("", { headers: { authorization: "Bearer no" } })).status).toBe(401);
		const machine = app.tokens(ann, "pi-env", randomUUID()).access;
		expect((await mine.call("", { headers: { authorization: `Bearer ${machine}` } })).status).toBe(403);
	});

	it("takes what fits, and has room again after a deletion", async () => {
		const carol = app.person("carol");
		const mine = pi(carol);
		const half = Buffer.alloc(600_000, 1);
		expect((await mine.put("big", 0, 1, half)).status).toBe(201);
		const full = await mine.put("more", 0, 1, half);
		expect(full.status).toBe(507);
		expect((await mine.call("/more")).status).toBe(404);
		await mine.call("/big", { method: "DELETE" });
		expect((await mine.put("more", 0, 1, half)).status).toBe(201);
	});

	it("keeps nothing of an upload that was cut", async () => {
		const mine = pi(ann);
		const token = app.tokens(ann).access;
		await new Promise<void>((resolve) => {
			const request = httpRequest({
				host: "127.0.0.1",
				port: app.port,
				method: "PUT",
				path: `/v1/servers/${mine.device}/sync/sessions/cut/batches/0?to=3`,
				headers: { host: new URL(app.gateway).host, authorization: `Bearer ${token}`, "pi-sync-protocol": "1" },
			});
			request.on("error", () => resolve());
			request.write("half of it", () => setTimeout(() => request.destroy(), 100));
		});
		// The next one is not held up by it.
		expect((await mine.put("cut", 0, 3, "whole")).status).toBe(201);
		expect(String((await mine.call("/cut/batches/0")).body)).toBe("whole");
	});

	it("goes with its person's account", async () => {
		const dan = app.person("dan");
		await pi(dan).put("s", 0, 1);
		const folder = join(app.data, "backups", dan);
		expect(readdirSync(folder)).toEqual(["s"]);
		app.get(Accounts).remove(dan);
		await eventually("they are gone", async () => !existsSync(folder));
	});

	it("goes with nobody who has no account, whatever they are called", async () => {
		const beside = join(app.data, "beside");
		mkdirSync(beside);
		for (const id of ["../../beside", "../beside", "..", "", "."]) app.get(Accounts).remove(id);
		await new Promise((resolve) => setTimeout(resolve, 200));
		expect(existsSync(beside)).toBe(true);
		expect(existsSync(join(app.data, "backups", ann))).toBe(true);
	});
});
