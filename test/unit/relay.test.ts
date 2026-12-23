// The relay against a host and browsers that do what real ones don't.

import { createHash, randomBytes, randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { WebSocket } from "ws";
import { Directory } from "../../src/domains/directory/index.ts";
import { Tokens } from "../../src/domains/tokens/index.ts";
import { Views } from "../../src/domains/viewing/index.ts";
import { type App, connected, ScriptedHost, startApp } from "../support/app.ts";
import { bodyOf, type RawRequest, send } from "../support/http.ts";
import { eventually } from "../support/processes.ts";

const WINDOW = 256 * 1024;

let app: App;
let ann: string;
let eve: string;

beforeAll(async () => {
	app = await startApp();
	ann = app.person("ann");
	eve = app.person("eve");
});

afterAll(() => app.stop());

const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** A connected Pi of Ann's and a view cookie of `viewer` for it. */
async function setUp(viewer = ann) {
	const server = randomUUID();
	const tokens = app.tokens(ann);
	const host = await connected(app, tokens.access, { server, query: { channel_tickets: "1", name: "Desk" } });
	const origin = String(host.headers["x-radius-origin"]);
	if (viewer !== ann) app.get(Directory).report(server, [viewer], []);
	return { server, tokens, host, origin, cookie: await view(server, viewer) };
}

/** Opens `server` as `viewer` does through the gateway; the view cookie. */
async function view(server: string, viewer: string): Promise<string> {
	const url = grant(server, viewer);
	const answer = await send(app, url.origin, { path: url.pathname + url.search });
	return String(answer.headers["set-cookie"]).split(";")[0]!;
}

function grant(server: string, viewer: string): URL {
	const { access } = app.tokens(viewer);
	const means = { grant: app.get(Tokens).bearer(access)!.grant };
	return new URL(app.get(Views).open({ person: viewer, means }, app.get(Directory).byId(server)!, "/")!);
}

describe("a request through the relay", () => {
	let made: Awaited<ReturnType<typeof setUp>>;
	beforeEach(async () => {
		made = await setUp();
	});

	it("comes to the Pi as its viewer's, without cookies or anything the relay alone says", async () => {
		const { host, origin, cookie } = made;
		const headers = {
			cookie: `${cookie}; other=1`,
			"x-radius-shell-origin": "https://evil.example",
			"x-pi-radius-principal": "owner",
			"x-forwarded-for": "203.0.113.9",
			"accept-language": "cs",
		};
		const answer = send(app, origin, { path: "/w/a?b=c", headers });
		const opened = await host.opened();
		expect(opened).toMatchObject({
			kind: "http",
			principal: { kind: "user", id: ann },
			public_origin: origin,
			window: WINDOW,
			request: { method: "GET", path: "/w/a?b=c" },
		});
		const { headers: passed } = opened.request as { headers: [string, string][] };
		expect(passed).toContainEqual(["x-radius-shell-origin", app.shell]);
		expect(passed).toContainEqual(["accept-language", "cs"]);
		expect(JSON.stringify(passed)).not.toMatch(/evil|cookie|x-pi-radius|203\.0\.113/i);
		const id = opened.connection_id;
		const given = [
			["set-cookie", "a=b; Domain=radius.localhost"],
			["cdn-cache-control", "public"],
			["clear-site-data", '"cookies"'],
			["x-radius-admit", id],
			["x-kept", "yes"],
		];
		host.say({ type: "response", connection_id: id, status: 201, headers: given });
		host.send(id, Buffer.from("hi"));
		host.send(id, "end");
		const response = await answer;
		expect(response.statusCode).toBe(201);
		expect(response.headers).toMatchObject({ "x-kept": "yes", "cdn-cache-control": "no-store" });
		for (const name of ["set-cookie", "clear-site-data", "x-radius-admit"])
			expect(response.headers).not.toHaveProperty(name);
		expect(String(await bodyOf(response))).toBe("hi");
	});

	it("sends a large body only as the Pi takes it", async () => {
		const { host, origin, cookie } = made;
		const body = randomBytes(3 * 1024 * 1024);
		const answer = send(app, origin, { method: "POST", path: "/up", headers: { cookie, origin }, body });
		const { connection_id: id } = await host.opened();
		const received = () =>
			Buffer.concat(host.frames.filter(({ channel }) => channel === id).map(({ payload }) => payload));
		await eventually("a window arrives", async () => received().byteLength === WINDOW);
		await new Promise((resolve) => setTimeout(resolve, 100));
		expect(received().byteLength).toBe(WINDOW);
		let credited = 0;
		await eventually("the end arrives", async () => {
			const bytes = received().byteLength - credited;
			if (bytes > 0) host.say({ type: "credit", connection_id: id, bytes });
			credited += bytes;
			return host.frames.some(({ channel, end }) => channel === id && end);
		});
		expect(host.frames.filter(({ channel, end }) => channel === id && end)).toHaveLength(1);
		expect(hashOf(received())).toBe(hashOf(body));
		host.say({ type: "response", connection_id: id, status: 200, headers: [] });
		host.send(id, "end");
		expect((await answer).statusCode).toBe(200);
	});

	it("credits the Pi only for what the browser took", async () => {
		const { host, origin, cookie } = made;
		const answer = send(app, origin, { headers: { cookie } });
		const { connection_id: id } = await host.opened();
		host.say({ type: "response", connection_id: id, status: 200, headers: [] });
		const response = await answer;
		response.pause();
		const credit = () =>
			host.messages
				.filter((message) => message.type === "credit" && message.connection_id === id)
				.reduce((sum, { bytes }) => sum + Number(bytes), 0);
		const body = randomBytes(32 * 1024 * 1024);
		let sent = 0;
		const pump = () => {
			while (sent < body.byteLength && sent < WINDOW + credit()) {
				const part = Math.min(64 * 1024, body.byteLength - sent, WINDOW + credit() - sent);
				host.send(id, body.subarray(sent, sent + part));
				sent += part;
			}
		};
		const timer = setInterval(pump, 1);
		await new Promise((resolve) => setTimeout(resolve, 1_000));
		// The browser reads nothing: only what sockets hold on the way was taken.
		expect(sent).toBeLessThan(body.byteLength / 2);
		const reading = bodyOf(response);
		await eventually("all is sent", async () => sent === body.byteLength);
		clearInterval(timer);
		host.send(id, "end");
		expect(hashOf(await reading)).toBe(hashOf(body));
	});

	it("ends where the Pi says it does, or is cut", async () => {
		const { host, origin, cookie } = await setUp();
		const answered = async (seen: number, headers: [string, string][], body: string) => {
			const answer = send(app, origin, { headers: { cookie } });
			const { connection_id: id } = await host.opened(seen);
			host.say({ type: "response", connection_id: id, status: 200, headers });
			host.send(id, Buffer.from(body));
			host.send(id, "end");
			const response = await answer;
			return bodyOf(response).then(
				(got) => `${response.statusCode} ${got}`,
				() => "cut",
			);
		};
		const length = (value: string): [string, string] => ["content-length", value];
		expect(await answered(0, [length("4")], "four")).toBe("200 four");
		expect(await answered(1, [length("4"), length("4")], "four")).toBe("200 four");
		expect(await answered(2, [length("4")], "four and more")).toBe("cut");
		expect(await answered(3, [length("40")], "four")).toBe("cut");
		expect(await answered(4, [length("4"), length("5")], "four")).toContain("502");
		expect(await answered(5, [length("+4")], "four")).toContain("502");
	});

	it("costs nobody else their page when the Pi breaks the protocol on it", async () => {
		const { host, origin, cookie } = made;
		const ask = async (seen: number) => {
			const answer = send(app, origin, { headers: { cookie } });
			return { answer, id: (await host.opened(seen)).connection_id };
		};
		const flood = await ask(0);
		host.say({ type: "response", connection_id: flood.id, status: 200, headers: [] });
		const flooded = await flood.answer;
		flooded.pause();
		flooded.on("error", () => {});
		for (let part = 0; part < 200; part++) host.send(flood.id, Buffer.alloc(WINDOW));
		await eventually("the flood is cut", async () =>
			host.messages.some(({ type, connection_id }) => type === "connection_close" && connection_id === flood.id),
		);
		const wrong = await ask(1);
		host.say({ type: "response", connection_id: wrong.id, status: 200, headers: [["x-a", "b\r\nx-c: d"]] });
		expect((await wrong.answer).statusCode).toBe(502);
		const early = await ask(2);
		host.send(early.id, Buffer.from("a body before its head"));
		expect((await early.answer).statusCode).toBe(502);
		host.say("no JSON");
		host.say({ type: "response", connection_id: randomUUID(), status: 7, headers: [] });
		const good = await ask(3);
		host.say({ type: "response", connection_id: good.id, status: 204, headers: [] });
		host.send(good.id, "end");
		expect((await good.answer).statusCode).toBe(204);
	});

	it("is told to the Pi when the browser leaves", async () => {
		const { host, origin, cookie } = made;
		const answer = send(app, origin, { headers: { cookie } });
		const { connection_id: id } = await host.opened();
		host.say({ type: "response", connection_id: id, status: 200, headers: [] });
		(await answer).destroy();
		await eventually("the close arrives", async () =>
			host.messages.some(({ type, connection_id }) => type === "connection_close" && connection_id === id),
		);
	});

	it("is answered at once when the Pi goes away", async () => {
		const { host, origin, cookie } = made;
		const answer = send(app, origin, { headers: { cookie } });
		await host.opened();
		host.close();
		expect((await answer).statusCode).toBe(502);
		expect((await send(app, origin, { headers: { cookie } })).statusCode).toBe(503);
	});

	it("is refused when another page sends it with the viewer's cookie", async () => {
		const { host, origin, cookie } = made;
		const other = (await setUp(eve)).origin;
		const attempts: RawRequest[] = [
			{ method: "POST", headers: { cookie, origin: other, "sec-fetch-site": "same-site" } },
			{ headers: { cookie, origin: other, "sec-fetch-site": "same-site", "sec-fetch-mode": "cors" } },
			{ headers: { cookie, "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" } },
			{ method: "POST", headers: { cookie, "sec-fetch-site": "same-site", "sec-fetch-mode": "navigate" } },
		];
		for (const attempt of attempts) expect((await send(app, origin, attempt)).statusCode).toBe(403);
		const status = await upgrade(origin, { cookie, origin: other });
		expect(status).toBe(403);
		expect(host.messages.filter(({ type }) => type === "connection_open")).toHaveLength(0);
	});

	it("is refused when it is malformed", async () => {
		const { origin, cookie } = made;
		expect((await send(app, origin, { method: "TRACE", headers: { cookie } })).statusCode).toBe(405);
		expect((await send(app, origin, { path: `/${"a".repeat(9_000)}`, headers: { cookie } })).statusCode).toBe(414);
	});
});

/** A WebSocket to `origin`: open, or the status it was refused with. */
function upgrade(origin: string, headers: Record<string, string>): Promise<WebSocket | number> {
	const url = `ws://127.0.0.1:${app.port}/live`;
	const socket = new WebSocket(url, ["first", "second"], { headers: { ...headers, host: new URL(origin).host } });
	return new Promise((resolve, reject) => {
		socket.on("open", () => resolve(socket));
		socket.on("unexpected-response", (_request, { statusCode }) => {
			socket.terminate();
			resolve(statusCode ?? 0);
		});
		socket.on("error", reject);
	});
}

describe("a WebSocket through the relay", () => {
	const pair = (server: string, id: string, ticket: string) =>
		new Promise<WebSocket | number>((resolve) => {
			const url = `${app.gateway.replace("http", "ws")}/v1/servers/${server}/channels/${id}`;
			const headers = { "x-radius-channel-ticket": ticket };
			const socket = new WebSocket(url, "pi-server.channel.v1", { headers });
			socket.on("open", () => resolve(socket));
			socket.on("unexpected-response", (_request, { statusCode }) => {
				socket.terminate();
				resolve(statusCode ?? 0);
			});
			socket.on("error", () => {});
		});

	it("joins the browser to the socket the Pi opens, with its ticket, once", async () => {
		const { server, host, origin, cookie } = await setUp();
		const browsing = upgrade(origin, { cookie, origin });
		const { connection_id: id, channel_ticket: ticket, kind } = await host.opened();
		expect(kind).toBe("ws");
		expect(await pair(server, id, "wrong")).toBe(401);
		const pi = (await pair(server, id, String(ticket))) as WebSocket;
		const browser = (await browsing) as WebSocket;
		expect(browser.protocol).toBe("first");
		expect(await pair(server, id, String(ticket))).toBe(401);
		const heard = new Promise((resolve) => pi.once("message", (data, binary) => resolve([String(data), binary])));
		browser.send("to the Pi");
		expect(await heard).toEqual(["to the Pi", false]);
		const large = randomBytes(5 * 1024 * 1024);
		const got = new Promise<Buffer>((resolve) => browser.once("message", (data: Buffer) => resolve(data)));
		pi.send(large);
		expect(hashOf(await got)).toBe(hashOf(large));
		const closed = new Promise((resolve) => browser.once("close", (code, reason) => resolve([code, String(reason)])));
		pi.close(4001, "enough");
		expect(await closed).toEqual([4001, "enough"]);
	});

	it("opens nothing for what is no WebSocket", async () => {
		const { host, origin, cookie } = await setUp();
		const good = { "sec-websocket-key": randomBytes(16).toString("base64"), "sec-websocket-version": "13" };
		const asked = [{}, { ...good, "sec-websocket-version": "7" }, { ...good, "sec-websocket-key": "short" }];
		for (const headers of asked) {
			const upgrading = { connection: "Upgrade", upgrade: "websocket", cookie, origin };
			expect((await send(app, origin, { path: "/live", headers: { ...upgrading, ...headers } })).statusCode).toBe(400);
		}
		expect(host.messages.some(({ type }) => type === "connection_open")).toBe(false);
	});

	it("is refused as the Pi refuses it", async () => {
		const { host, origin, cookie } = await setUp();
		const browsing = upgrade(origin, { cookie, origin });
		const { connection_id: id } = await host.opened();
		host.say({ type: "connection_close", connection_id: id, code: 1008 });
		expect(await browsing).toBe(403);
	});
});

describe("a view", () => {
	it("is opened by a grant once, at its own origin, and not from another site", async () => {
		const { server } = await setUp();
		const other = await setUp();
		const url = grant(server, ann);
		const path = url.pathname + url.search;
		const fromElsewhere = { "sec-fetch-site": "cross-site" };
		expect((await send(app, url.origin, { path, headers: fromElsewhere })).statusCode).toBe(403);
		const answer = await send(app, url.origin, { path });
		expect(answer.statusCode).toBe(302);
		expect(String(answer.headers["set-cookie"])).toMatch(/HttpOnly; SameSite=Lax/);
		expect((await send(app, url.origin, { path })).statusCode).toBe(403);
		const misplaced = grant(server, ann);
		const elsewhere = { path: misplaced.pathname + misplaced.search };
		expect((await send(app, other.origin, elsewhere)).statusCode).toBe(403);
	});

	it("works at its own origin only", async () => {
		const [one, two] = [await setUp(), await setUp()];
		const headers = { cookie: one.cookie, "sec-fetch-mode": "navigate" };
		expect((await send(app, two.origin, { headers })).statusCode).toBe(302);
	});

	it("leads nowhere else", async () => {
		const { server } = await setUp();
		for (const path of ["//evil.example/", "https://evil.example/", "/\\evil.example"]) {
			const url = grant(server, ann);
			url.searchParams.set("path", path);
			const answer = await send(app, url.origin, { path: url.pathname + url.search });
			expect(answer.headers.location).toBe("/");
		}
	});

	it("ends, with what is open by it, when the Pi stops letting the person in", async () => {
		const { server, host, origin, cookie } = await setUp(eve);
		const answer = send(app, origin, { headers: { cookie } });
		const { connection_id: id, principal } = await host.opened();
		expect(principal).toMatchObject({ kind: "user", id: eve });
		host.say({ type: "response", connection_id: id, status: 200, headers: [] });
		const response = await answer;
		const cut = new Promise((resolve) => response.on("error", resolve));
		response.resume();
		app.get(Directory).report(server, [], []);
		await cut;
		expect((await send(app, origin, { headers: { cookie } })).statusCode).toBe(401);
	});

	it("ends when its browser leaves", async () => {
		const { origin, cookie } = await setUp();
		// Not when another page of the same site has it leave, nor does one use up the browser's attempts.
		const other = { "sec-fetch-site": "same-site", "sec-fetch-mode": "no-cors" };
		const forced = await send(app, origin, { path: "/__leave", headers: { cookie, ...other } });
		expect(forced.statusCode).toBe(403);
		for (let more = 0; more < 70; more++) {
			expect((await send(app, origin, { path: "/__grant?token=x", headers: other })).statusCode).toBe(403);
		}
		expect((await send(app, origin, { path: "/__grant?token=x", headers: {} })).statusCode).toBe(403);
		const left = await send(app, origin, { path: "/__leave", headers: { cookie } });
		expect(left.headers).toMatchObject({ location: app.shell });
		expect(String(left.headers["set-cookie"])).toContain("Max-Age=0");
		expect((await send(app, origin, { headers: { cookie } })).statusCode).toBe(401);
	});

	it("is not given to someone the Pi doesn't let in", async () => {
		const { server } = await setUp();
		const { access } = app.tokens(eve);
		const { id: organization } = (await (
			await fetch(`${app.gateway}/v1/context`, { headers: { authorization: `Bearer ${access}` } })
		)
			.json()
			.then((body) => (body as { organization: { id: string } }).organization)) as { id: string };
		const answer = await fetch(`${app.gateway}/v1/pi/servers/${organization}/${server}/open?path=/`, {
			method: "POST",
			headers: { authorization: `Bearer ${access}` },
		});
		expect(answer.status).toBe(404);
	});
});

describe("an invite link's pass", () => {
	const PREFIX = "/_pi-roam/invite/";

	/** A Pi of Ann's that takes people by link, and someone on their way in. */
	async function onTheWay() {
		const server = randomUUID();
		const host = await connected(app, app.tokens(ann).access, { server, query: { join_prefix: PREFIX } });
		const join = new URL(String(host.headers["x-radius-join-url"]));
		const api = `/api/join/${join.pathname.split("/").at(-1)}`;
		const enter = (headers: Record<string, string>, as = "guest") => {
			const body = Buffer.from(JSON.stringify({ token: "id.secret", as }));
			return send(app, app.shell, { method: "POST", path: api, headers, body });
		};
		const answer = await enter({ origin: app.shell });
		const url = new URL((JSON.parse(String(await bodyOf(answer))) as { url: string }).url);
		const taken = await send(app, url.origin, { path: url.pathname + url.search });
		expect(taken.headers.location).toBe(`${PREFIX}id.secret`);
		const pass = String(taken.headers["set-cookie"]).split(";")[0]!;
		return { server, host, api, enter, origin: url.origin, pass };
	}

	it("opens the invite page and what lies under it, and nothing else", async () => {
		const { host, origin, pass } = await onTheWay();
		const load = (path: string) => send(app, origin, { path, headers: { cookie: pass, "sec-fetch-mode": "navigate" } });
		for (const path of [
			"/",
			"/_pi-roam/",
			`${PREFIX}../sign-in/radius/`,
			`${PREFIX}%2e%2e/x`,
			`${PREFIX}..%2fx`,
			`${PREFIX}a%5c..`,
		]) {
			expect((await load(path)).statusCode).toBe(302);
		}
		expect(host.messages.some(({ type }) => type === "connection_open")).toBe(false);
		void load(`${PREFIX}id.secret`).catch(() => {});
		expect((await host.opened()).principal).toMatchObject({ kind: "joining" });
	});

	it("makes a guest of the request the Pi admits, and of no other", async () => {
		const { server, host, origin, pass } = await onTheWay();
		const post = async (seen: number, admit: (id: string) => string) => {
			const headers = { cookie: pass, origin };
			const answer = send(app, origin, { method: "POST", path: PREFIX, headers });
			const { connection_id: id, principal } = await host.opened(seen);
			const admitted = [["x-radius-admit", admit((principal as { id: string }).id)]];
			host.say({ type: "response", connection_id: id, status: 200, headers: admitted });
			host.send(id, "end");
			return (await answer).headers["set-cookie"]?.[0]?.split(";")[0];
		};
		expect(await post(0, () => randomUUID())).toBeUndefined();
		let admission = "";
		const guest = await post(1, (id) => {
			admission = id;
			return id;
		});
		expect(guest).toMatch(/^openradius\.guest=/);
		const visit = () => send(app, origin, { headers: { cookie: guest!, "sec-fetch-mode": "navigate" } });
		const visiting = visit();
		const opened = await host.opened(2);
		expect(opened.principal).toEqual({ kind: "guest", id: admission });
		host.say({ type: "connection_close", connection_id: opened.connection_id, code: 1011 });
		await visiting;
		// The Pi's report names them, then no longer: their access is over at once.
		app.get(Directory).report(server, [], [admission]);
		app.get(Directory).report(server, [], []);
		const ended = await visit();
		expect(ended.statusCode).toBe(403);
		expect(String(await bodyOf(ended))).toContain("Your access to this Pi has ended. Ask ann");
		// A guest is one at this Pi alone.
		const elsewhere = await setUp();
		const headers = { cookie: guest!, "sec-fetch-mode": "navigate" };
		expect((await send(app, elsewhere.origin, { headers })).statusCode).toBe(302);
	});

	it("makes a few guests at most", async () => {
		const { host, origin, pass } = await onTheWay();
		const cookies: (string | undefined)[] = [];
		for (let seen = 0; seen < 5; seen++) {
			const answer = send(app, origin, { method: "POST", path: PREFIX, headers: { cookie: pass, origin } });
			const { connection_id: id, principal } = await host.opened(seen);
			const headers = [["x-radius-admit", (principal as { id: string }).id]];
			host.say({ type: "response", connection_id: id, status: 200, headers });
			host.send(id, "end");
			cookies.push((await answer).headers["set-cookie"]?.[0]);
		}
		expect(cookies.map((cookie) => cookie !== undefined)).toEqual([true, true, true, false, false]);
	});

	it("is given to the shell's own page alone", async () => {
		const { enter, origin, api } = await onTheWay();
		expect((await enter({ origin })).statusCode).toBe(403);
		expect((await enter({})).statusCode).toBe(403);
		expect((await enter({ origin: app.shell }, "account")).statusCode).toBe(401);
		const info = await send(app, app.shell, { path: api });
		expect(JSON.parse(String(await bodyOf(info)))).toMatchObject({ standing: "ready", owner: "ann", me: null });
		const gone = await send(app, app.shell, { path: "/api/join/0000" });
		expect(JSON.parse(String(await bodyOf(gone)))).toEqual({ standing: "gone", me: null });
	});
});

describe("a machine", () => {
	const V5 = { protocol: "pi-server.host.v5" };

	/** A machine of Ann's that enrolled and connected. */
	async function machine() {
		const server = randomUUID();
		const { access, grant: of } = app.tokens(ann, "pi-env", server);
		app.get(Directory).arrive({ id: server, kind: "env", person: ann, grant: of, name: "Box" });
		return { server, access, host: await connected(app, access, { ...V5, server }) };
	}

	it("has a token for its own connection alone", async () => {
		const { access } = await machine();
		const headers = { authorization: `Bearer ${access}` };
		for (const path of ["/v1/context", "/v1/pi/servers", "/v1/pi/servers/org/x/open"]) {
			const method = path.endsWith("open") ? "POST" : "GET";
			expect((await fetch(`${app.gateway}${path}`, { method, headers })).status).toBe(403);
		}
		expect(await ScriptedHost.connect(app, access, { ...V5, server: randomUUID() })).toBe(403);
		expect(await ScriptedHost.connect(app, access, { server: (await machine()).server })).toBe(403);
	});

	it("takes its owner's channels, and nobody else's", async () => {
		const { server, access, host } = await machine();
		const client = { server, protocol: "pi-server.client.v2" };
		expect(await ScriptedHost.connect(app, app.tokens(eve).access, client)).toBe(404);
		expect(await ScriptedHost.connect(app, access, client)).toBe(403);
		const opening = ScriptedHost.connect(app, app.tokens(ann).access, client);
		const opened = await host.opened();
		expect(opened).toMatchObject({ kind: "ws", principal: { kind: "user", id: ann } });
		expect(opened).not.toHaveProperty("request");
		host.say({ type: "connection_close", connection_id: opened.connection_id, code: 1011 });
		expect(await opening).toBe(502);
		host.close();
		await eventually("it is offline", async () => !app.get(Directory).isOnline(server));
		expect(await ScriptedHost.connect(app, app.tokens(ann).access, client)).toBe(503);
	});
});

describe("a host", () => {
	it("can't take another person's server, or connect with another client's tokens", async () => {
		const { server } = await setUp();
		const theirs = app.tokens(eve).access;
		expect(await ScriptedHost.connect(app, theirs, { server, query: { replace: "1" } })).toBe(403);
		const machine = app.tokens(ann, "pi-env").access;
		expect(await ScriptedHost.connect(app, machine)).toBe(403);
		// A machine's token without a machine's name would be good for each of the person's.
		expect(await ScriptedHost.connect(app, machine, { protocol: "pi-server.host.v5" })).toBe(403);
		expect(await ScriptedHost.connect(app, "nonsense")).toBe(401);
	});

	it("can't change another person's server", async () => {
		const { server } = await setUp();
		const headers = { authorization: `Bearer ${app.tokens(eve).access}`, "content-type": "application/json" };
		const access = JSON.stringify({ users: [eve], admissions: [] });
		const url = `${app.gateway}/v1/servers/${server}`;
		expect((await fetch(`${url}/access`, { method: "PUT", headers, body: access })).status).toBe(404);
		expect((await fetch(`${url}/name`, { method: "PUT", headers, body: '{"name":"Mine"}' })).status).toBe(404);
	});

	it("waits for the one connected, or replaces it", async () => {
		const { server, host, tokens } = await setUp();
		expect(await ScriptedHost.connect(app, tokens.access, { server })).toBe(409);
		await connected(app, tokens.access, { server, query: { replace: "1" } });
		expect(await host.closed).toEqual({ code: 1012, reason: "Server host replaced" });
		expect(app.get(Directory).isOnline(server)).toBe(true);
	});

	it("is cut off when its sign-in ends", async () => {
		const { host, tokens, server } = await setUp();
		app.get(Tokens).revoke(app.get(Tokens).bearer(tokens.access)!.grant);
		expect((await host.closed).code).toBe(1008);
		expect(await ScriptedHost.connect(app, tokens.access, { server })).toBe(401);
	});
});
