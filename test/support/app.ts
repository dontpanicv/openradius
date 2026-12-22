// The server inside the test's own process, with its services at hand, and a host whose every message a test writes.

import { randomUUID } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { request as httpRequest, type IncomingHttpHeaders, type IncomingMessage } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type Context, Effect, Exit, Layer, Scope } from "effect";
import { WebSocket } from "ws";
import { serverLayer } from "../../src/app.ts";
import type { Accounts } from "../../src/domains/accounts/index.ts";
import { user } from "../../src/domains/accounts/schema.ts";
import type { Directory } from "../../src/domains/directory/index.ts";
import { clientOf } from "../../src/domains/tokens/clients.ts";
import { Tokens } from "../../src/domains/tokens/index.ts";
import type { Views } from "../../src/domains/viewing/index.ts";
import { Database } from "../../src/platform/database.ts";
import { eventually, freePort } from "./processes.ts";

type Services = Accounts | Database | Directory | Tokens | Views;

export type App = Awaited<ReturnType<typeof startApp>>;

export async function startApp() {
	// The web app itself is not what these tests are about.
	if (!existsSync("dist/web/index.html")) {
		mkdirSync("dist/web", { recursive: true });
		writeFileSync("dist/web/index.html", "<!doctype html>");
	}
	const port = await freePort();
	const data = mkdtempSync(join(tmpdir(), "openradius-"));
	const scope = await Effect.runPromise(Scope.make());
	const env = {
		OPENRADIUS_GATEWAY: `http://127.0.0.1:${port}`,
		OPENRADIUS_SHELL: `http://app.radius.localhost:${port}`,
		OPENRADIUS_TUNNEL: `http://*.tun.radius.localhost:${port}`,
		OPENRADIUS_LISTEN: `127.0.0.1:${port}`,
		OPENRADIUS_DATA: data,
	};
	const services: Context.Context<Services> = await Effect.runPromise(Layer.buildWithScope(serverLayer(env), scope));
	const get = <I extends Services, S>(service: Context.Key<I, S>): S =>
		Effect.runSync(Effect.provide(service, services) as Effect.Effect<S>);
	return {
		port,
		gateway: env.OPENRADIUS_GATEWAY,
		shell: env.OPENRADIUS_SHELL,
		get,
		/** Makes an account named `name`; its id. */
		person: (name: string): string => {
			const id = `usr_${name}`;
			const at = new Date();
			get(Database)
				.insert(user)
				.values({ id, name, email: `${id}@example.com`, createdAt: at, updatedAt: at })
				.run();
			return id;
		},
		/** Tokens of a Pi (or a machine) of `person`. */
		tokens: (person: string, client: "pi-gateway" | "pi-env" = "pi-gateway") =>
			get(Tokens).issue(clientOf(client)!, person, "gateway"),
		stop: async () => {
			await Effect.runPromise(Scope.close(scope, Exit.void));
			rmSync(data, { recursive: true, force: true });
		},
	};
}

type Message = { readonly type: string; readonly connection_id: string; readonly [field: string]: unknown };

/** A connected host the test plays. */
export class ScriptedHost {
	readonly messages: Message[] = [];
	readonly frames: { readonly channel: string; readonly end: boolean; readonly payload: Buffer }[] = [];
	readonly closed: Promise<{ readonly code: number; readonly reason: string }>;
	/** The addresses the relay gave it. */
	headers: IncomingHttpHeaders = {};
	readonly #socket: WebSocket;

	private constructor(socket: WebSocket) {
		this.#socket = socket;
		socket.on("upgrade", ({ headers }) => {
			this.headers = headers;
		});
		socket.on("message", (data: Buffer, binary) => {
			if (!binary) return void this.messages.push(JSON.parse(String(data)) as Message);
			this.frames.push({ channel: uuidOf(data.subarray(2, 18)), end: data[1] === 3, payload: data.subarray(18) });
		});
		this.closed = new Promise((resolve) => {
			socket.on("close", (code, reason) => resolve({ code, reason: String(reason) }));
		});
	}

	/** Connects as `server` with `bearer`; the refusal's status when the relay refuses it. */
	static connect(app: App, bearer: string, options: ConnectOptions = {}): Promise<ScriptedHost | number> {
		const { server = randomUUID(), protocol = "pi-server.host.v6", query = {} } = options;
		const url = new URL(`/v1/servers/${server}/connect`, app.gateway.replace("http", "ws"));
		for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value);
		const socket = new WebSocket(url, protocol, { headers: { authorization: `Bearer ${bearer}` } });
		const host = new ScriptedHost(socket);
		return new Promise((resolve, reject) => {
			socket.on("open", () => resolve(host));
			socket.on("unexpected-response", (_request, { statusCode }) => {
				socket.terminate();
				resolve(statusCode ?? 0);
			});
			socket.on("error", reject);
		});
	}

	say(message: object | string): void {
		this.#socket.send(typeof message === "string" ? message : JSON.stringify({ version: 2, ...message }));
	}

	send(channel: string, payload: Buffer | "end"): void {
		const head = Buffer.from([2, payload === "end" ? 3 : 1]);
		const id = Buffer.from(channel.replaceAll("-", ""), "hex");
		this.#socket.send(Buffer.concat([head, id, payload === "end" ? Buffer.alloc(0) : payload]));
	}

	/** The next channel the relay opens (after `seen` of them). */
	opened(seen = 0): Promise<Message> {
		return eventually("a channel opens", async () => {
			return this.messages.filter(({ type }) => type === "connection_open")[seen];
		});
	}

	close(): void {
		this.#socket.terminate();
	}
}

type ConnectOptions = {
	readonly server?: string;
	readonly protocol?: string;
	readonly query?: Readonly<Record<string, string>>;
};

function uuidOf(bytes: Buffer): string {
	const hex = bytes.toString("hex");
	return [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join("-");
}

/** A host that must connect. */
export async function connected(app: App, bearer: string, options: ConnectOptions = {}): Promise<ScriptedHost> {
	const host = await ScriptedHost.connect(app, bearer, options);
	if (typeof host === "number") throw new Error(`refused with ${host}`);
	return host;
}

export type RawRequest = {
	readonly method?: string;
	readonly path?: string;
	readonly headers?: Readonly<Record<string, string>>;
	readonly body?: Buffer;
};

/** A request to `origin`, every header as given; its response with the body still unread. */
export function send(app: App, origin: string, raw: RawRequest = {}): Promise<IncomingMessage> {
	return new Promise((resolve, reject) => {
		const { method = "GET", path = "/", headers = {}, body } = raw;
		const options = {
			host: "127.0.0.1",
			port: app.port,
			method,
			path,
			headers: { ...headers, host: new URL(origin).host },
		};
		const request = httpRequest({ ...options, agent: false }, resolve);
		request.on("error", reject);
		request.end(body);
	});
}

export async function bodyOf(response: IncomingMessage): Promise<Buffer> {
	const parts: Buffer[] = [];
	for await (const part of response) parts.push(part as Buffer);
	return Buffer.concat(parts);
}
