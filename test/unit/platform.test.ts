import { EventEmitter } from "node:events";
import { request as httpRequest, type IncomingMessage } from "node:http";
import { describe, expect, it, vi } from "vitest";
import { Accounts } from "../../src/domains/accounts/index.ts";
import { isLoopbackRedirect } from "../../src/domains/tokens/clients.ts";
import { SlowBodies } from "../../src/front-door.ts";
import { attemptKey } from "../../src/platform/api.ts";
import { Changes } from "../../src/platform/changes.ts";
import { AttemptLimit, ExpiringMap } from "../../src/platform/limits.ts";
import { newUserCode, normalUserCode } from "../../src/platform/random.ts";
import { safeRoute } from "../../src/platform/route.ts";
import { readSettings } from "../../src/platform/settings.ts";
import { startApp } from "../support/app.ts";
import { bodyOf, send } from "../support/http.ts";
import { freePort } from "../support/processes.ts";

const GOOD = {
	OPENRADIUS_GATEWAY: "https://radius.example.com",
	OPENRADIUS_SHELL: "https://app.example.com/",
	OPENRADIUS_TUNNEL: "https://*.tun.example.com",
};

describe("the settings", () => {
	it("are read", () => {
		expect(readSettings(GOOD)).toMatchObject({
			shell: "https://app.example.com",
			tunnel: { scheme: "https:", suffix: "tun.example.com" },
			listen: { host: "127.0.0.1", port: 8787 },
			secure: true,
		});
	});

	it.each([
		["a missing address", { OPENRADIUS_SHELL: undefined }],
		["http away from this computer", { OPENRADIUS_GATEWAY: "http://radius.example.com" }],
		["a path", { OPENRADIUS_SHELL: "https://app.example.com/a" }],
		["a shell named like a Pi", { OPENRADIUS_SHELL: `https://${"a".repeat(32)}.tun.example.com` }],
		["one host for two", { OPENRADIUS_SHELL: GOOD.OPENRADIUS_GATEWAY }],
		["no wildcard", { OPENRADIUS_TUNNEL: "https://tun.example.com" }],
		["a wrong port", { OPENRADIUS_LISTEN: "127.0.0.1:99999" }],
	])("refuse %s", (_what, wrong) => {
		expect(() => readSettings({ ...GOOD, ...wrong })).toThrow();
	});
});

describe("a route", () => {
	it.each(["/", "/w/a?b=c", "/w/%C3%A9#x"])("may be %s", (route) => expect(safeRoute(route)).toBe(route));
	it.each(["", "w", "//evil.example", "/\\evil.example", "/a/../b", "https://evil.example/", "/a\nb"])(
		"may not be %j",
		(route) => expect(safeRoute(route)).toBeUndefined(),
	);
});

describe("a sign-in's redirect", () => {
	it.each(["http://127.0.0.1:1456/oauth/callback", "http://localhost:9000/x/pi.auth/callback", "http://[::1]:1/"])(
		"may go to %s",
		(uri) => expect(isLoopbackRedirect(uri)).toBe(true),
	);
	it.each([
		"https://127.0.0.1:1456/",
		"http://127.0.0.1/",
		"http://127.0.0.1.evil.example:80/",
		"http://localhost@evil.example:80/",
		"javascript:alert(1)",
	])("may not go to %s", (uri) => expect(isLoopbackRedirect(uri)).toBe(false));
});

describe("limits", () => {
	it("stop too many attempts of one key", () => {
		const limit = new AttemptLimit(2, 60_000);
		expect([limit.take("a"), limit.take("a"), limit.take("b")]).toEqual([0, 0, 0]);
		expect(limit.take("a")).toBeGreaterThan(0);
	});

	it("keep a map from growing", () => {
		const map = new ExpiringMap<number>(60_000, 3);
		for (let at = 0; at < 10; at++) map.set(String(at), at);
		expect([map.get("6"), map.get("7"), map.get("9")]).toEqual([undefined, 7, 9]);
		expect([map.take("9"), map.take("9")]).toEqual([9, undefined]);
	});
});

it("a typed code is read however it is typed", () => {
	const code = newUserCode();
	expect(normalUserCode(` ${code.toLowerCase().replace("-", " ")} `)).toBe(code);
	expect(normalUserCode("AAAA-AAAA")).toBeUndefined();
});

describe("names under one wildcard", () => {
	it("are told apart, and nothing between here and the browser keeps what they answer", async () => {
		const port = await freePort();
		const app = await startApp({
			OPENRADIUS_LISTEN: `127.0.0.1:${port}`,
			OPENRADIUS_GATEWAY: `http://radius.home.localhost:${port}`,
			OPENRADIUS_SHELL: `http://pi.home.localhost:${port}`,
			OPENRADIUS_TUNNEL: `http://*.home.localhost:${port}`,
		});
		const at = async (host: string, path = "/") => {
			const response = await send({ port }, `http://${host}.home.localhost:${port}`, { path });
			expect(response.headers["cdn-cache-control"]).toBe("no-store");
			return { status: response.statusCode, body: String(await bodyOf(response)) };
		};
		expect((await at("pi")).body).toContain("<!doctype html>");
		expect((await at("radius", "/healthz")).body).toBe('{"ok":true}');
		expect((await at("a".repeat(32))).status).toBe(401);
		expect((await at(`art--${"a".repeat(24)}`)).status).toBe(404);
		// Somebody else's name, or none.
		expect((await at("other")).status).toBe(404);
		await app.stop();
	});
});

describe("telling listeners", () => {
	it("goes on past one that fails", () => {
		const changes = new Changes();
		const told: string[] = [];
		changes.listen(() => told.push("one"));
		changes.listen(() => {
			throw new Error("broken");
		});
		changes.listen(() => told.push("three"));
		changes.tell();
		expect(told).toEqual(["one", "three"]);
	});
});

describe("a request's body", () => {
	it("is refused as soon as it is too long, also when its length isn't said", async () => {
		const app = await startApp();
		const status = await new Promise<number | undefined>((resolve, reject) => {
			const headers = { host: new URL(app.gateway).host, "content-type": "application/x-www-form-urlencoded" };
			const options = { host: "127.0.0.1", port: app.port, method: "POST", path: "/v1/oauth/token", headers };
			const request = httpRequest(options, (response) => {
				clearInterval(timer);
				request.destroy();
				resolve(response.statusCode);
			});
			// It never ends: only a limit on what came so far answers it.
			const timer = setInterval(() => request.write(Buffer.alloc(256 * 1024, "a")), 5);
			request.on("error", (error: NodeJS.ErrnoException) => (error.code === "EPIPE" ? undefined : reject(error)));
		});
		expect(status).toBe(413);
		await app.stop();
	});
});

describe("a sign-in link", () => {
	it("is a person's only one, and a new person's stay beside each other", async () => {
		const app = await startApp();
		const accounts = app.get(Accounts);
		const works = async (link: string) => {
			const headers = { "content-type": "application/json", origin: app.shell };
			const body = Buffer.from(JSON.stringify({ token: link.split("#")[1] }));
			const answer = await send(app, app.shell, {
				method: "POST",
				path: "/api/auth/sign-in-link/check",
				headers,
				body,
			});
			return answer.statusCode === 200;
		};
		const ann = app.person("ann");
		const [old, now] = [accounts.signInLink(ann), accounts.signInLink(ann)];
		const [one, two] = [accounts.memberLink(), accounts.memberLink()];
		expect(await Promise.all([old, now, one, two].map(works))).toEqual([false, true, true, true]);
		await app.stop();
	});
});

describe("a request's body that stops coming", () => {
	it("ends its request after a minute, and one that goes on does not", () => {
		vi.useFakeTimers();
		const slow = new SlowBodies();
		const request = () => {
			const one = Object.assign(new EventEmitter(), {
				headers: { "content-length": "1000000" },
				socket: { bytesRead: 100 },
				complete: false,
				destroy: vi.fn(),
			});
			slow.watch(one as unknown as IncomingMessage);
			return one;
		};
		const [stuck, going, done] = [request(), request(), request()];
		done.complete = true;
		slow.sweep();
		expect(stuck.destroy).not.toHaveBeenCalled();
		vi.advanceTimersByTime(61_000);
		going.socket.bytesRead += 10_000;
		slow.sweep();
		expect(stuck.destroy).toHaveBeenCalled();
		expect(going.destroy).not.toHaveBeenCalled();
		expect(done.destroy).not.toHaveBeenCalled();
		vi.useRealTimers();
	});
});

describe("whom attempts count for", () => {
	it("is an address, and for IPv6 its network", () => {
		expect(attemptKey("192.0.2.7")).toBe("192.0.2.7");
		expect(attemptKey("::ffff:192.0.2.7")).toBe("::ffff:192.0.2.7");
		expect(attemptKey("2001:db8:1:2:3:4:5:6")).toBe("2001:db8:1:2");
		expect(attemptKey("2001:db8:1:2::9")).toBe("2001:db8:1:2");
		expect(attemptKey("2001:db8::9")).toBe("2001:db8:0:0");
	});
});

describe("a map of things that expire", () => {
	it("says when it is full of live ones", () => {
		vi.useFakeTimers();
		const map = new ExpiringMap<number>(1_000, 2);
		map.set("a", 1);
		expect(map.hasRoom()).toBe(true);
		map.set("b", 2);
		expect(map.hasRoom()).toBe(false);
		vi.advanceTimersByTime(1_001);
		expect(map.hasRoom()).toBe(true);
		vi.useRealTimers();
	});
});

describe("an address read in two ways", () => {
	it("is refused everywhere", async () => {
		const app = await startApp();
		const pi = app.shell.replace("app.radius", `${"a".repeat(32)}.tun.radius`);
		for (const origin of [app.shell, app.gateway, pi]) {
			for (const path of ["//evil.example/api/auth/get-session", "http://evil.example/api/auth/get-session"]) {
				expect((await send(app, origin, { path })).statusCode).toBe(400);
			}
		}
		await app.stop();
	});
});
