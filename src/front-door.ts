// The HTTP server: one port, told apart by host name. The gateway's API, the shell and the tunnel origins share
// nothing but this.

import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { NodeHttpServer } from "@effect/platform-node";
import { Data, Effect, Layer, Schedule } from "effect";
import { HttpRouter } from "effect/http";
import { ADDRESS_HEADER } from "./domains/accounts/index.ts";
import { ArtifactPages } from "./domains/artifacts/index.ts";
import { backupRoutes } from "./domains/backups/index.ts";
import { connectingRoutes } from "./domains/connecting/index.ts";
import { directoryRoutes } from "./domains/directory/index.ts";
import { Relay } from "./domains/relay/index.ts";
import { rosterRoutes } from "./domains/roster/index.ts";
import { joinRoutes, Tunnel, viewingRoutes } from "./domains/viewing/index.ts";
import { clientAddress, json } from "./platform/api.ts";
import { Settings } from "./platform/settings.ts";
import { refuseUpgrade } from "./platform/upgrades.ts";
import { ShellApi } from "./shell/api.ts";
import { Site } from "./shell/site.ts";
import { toolRoutes } from "./tools.ts";

/** The most connections at once: a household's devices have a few hundred. */
const CONNECTIONS_MAX = 10_000;

/** How much of a request's body has to come in a minute, for the request to go on. */
const BODY_PER_MINUTE = 4096;
const MINUTE = 60_000;

/**
 * Ends requests whose bodies stopped coming. Not by a time for the whole: a Pi's backup takes as long as it takes. Those the
 * relay takes are let go: it has limits of its own for them.
 */
export class SlowBodies {
	readonly #read = new Map<IncomingMessage, { readonly bytes: number; readonly at: number }>();

	readonly watch = (request: IncomingMessage): void => {
		if (request.headers["content-length"] === undefined && request.headers["transfer-encoding"] === undefined) return;
		this.#read.set(request, { bytes: request.socket.bytesRead, at: Date.now() });
		request.once("close", () => this.#read.delete(request));
	};

	/** Somebody else sees to `request` from now on. */
	readonly release = (request: IncomingMessage): void => void this.#read.delete(request);

	readonly sweep = (): void => {
		const now = Date.now();
		for (const [request, before] of this.#read) {
			const bytes = request.socket.bytesRead;
			if (request.complete) this.#read.delete(request);
			else if (now - before.at < MINUTE) continue;
			else if (bytes - before.bytes < BODY_PER_MINUTE) request.destroy();
			else this.#read.set(request, { bytes, at: now });
		}
	};
}

export class ListenError extends Data.TaggedError("ListenError")<{ readonly message: string }> {}

/** What a Pi asks for that this server does not have: no models, so its list is empty instead of an error. */
const without = Layer.unwrap(
	Effect.map(Settings, ({ gateway }) =>
		Layer.mergeAll(
			HttpRouter.add("GET", "/v1/config", json({ baseUrl: `${gateway}/v1`, models: [] })),
			HttpRouter.add("GET", "/healthz", json({ ok: true })),
			HttpRouter.add("*", "/*", json({ ok: false, error: "not_found" }, 404)),
		),
	),
);

const gatewayRoutes = Layer.mergeAll(
	connectingRoutes,
	rosterRoutes,
	directoryRoutes,
	viewingRoutes,
	backupRoutes,
	toolRoutes,
	without,
);

/** Listens until its scope ends. */
export const frontDoor = Effect.gen(function* () {
	const { gateway, shell, listen, secure } = yield* Settings;
	const relay = yield* Relay;
	const tunnel = yield* Tunnel;
	const site = yield* Site;
	const artifacts = yield* ArtifactPages;
	const api = yield* ShellApi;
	const gatewayHandler = yield* NodeHttpServer.makeHandler(yield* HttpRouter.toHttpEffect(gatewayRoutes), {
		scope: yield* Effect.scope,
	});
	const joinHandler = yield* NodeHttpServer.makeHandler(yield* HttpRouter.toHttpEffect(joinRoutes), {
		scope: yield* Effect.scope,
	});
	const [gatewayHost, shellHost] = [new URL(gateway).host, new URL(shell).host];

	const server = createServer({
		// Longer than a proxy keeps an idle connection, so the proxy closes it first.
		keepAliveTimeout: 150_000,
		headersTimeout: 60_000,
		// An upload through the relay takes as long as it takes; its progress is the relay's to follow, others' `slow`'s.
		requestTimeout: 0,
	});
	server.maxConnections = CONNECTIONS_MAX;
	const slow = new SlowBodies();
	yield* Effect.sync(slow.sweep).pipe(Effect.repeat(Schedule.spaced("10 seconds")), Effect.forkScoped);
	server.on("request", (request, response) => {
		response.on("error", () => response.destroy());
		// A network that caches for its sites would give one person's files to the next who asks.
		response.setHeader("cdn-cache-control", "no-store");
		// Whatever stands in front: a browser that was here once comes by https alone.
		if (secure) response.setHeader("strict-transport-security", "max-age=31536000");
		const host = request.headers.host ?? "";
		request.headers[ADDRESS_HEADER] = clientAddress(request);
		const artifact = artifacts.artifactAt(host);
		slow.watch(request);
		// `//host/path` and whole addresses are read in more than one way: nothing here has any such.
		if (!/^\/(?![/\\])/.test(request.url ?? "")) response.writeHead(400).end();
		else if (artifact !== undefined) artifacts.request(request, response, artifact);
		else if (tunnel.serves(host))
			tunnel.request(request, response, () => {
				slow.release(request);
				// Once it is answered nobody follows what is still to come of it.
				response.once("finish", () => (request.complete ? undefined : slow.watch(request)));
			});
		else if (host === shellHost && request.url?.startsWith("/api/join/")) joinHandler(request, response);
		else if (host === shellHost) site.request(request, response);
		else if (host === gatewayHost) gatewayHandler(request, response);
		else response.writeHead(421, { "content-type": "text/plain" }).end("No such host here.\n");
	});
	server.on("upgrade", (request: IncomingMessage, socket: Duplex, head: Buffer) => {
		const host = request.headers.host ?? "";
		if (tunnel.serves(host)) tunnel.upgrade(request, socket, head);
		else if (host === shellHost) api.upgrade(request, socket, head);
		else if (host === gatewayHost) relay.upgrade(request, socket, head);
		else refuseUpgrade(socket, 421, "no_such_host");
	});

	yield* Effect.acquireRelease(
		Effect.callback<void, ListenError>((resume) => {
			server.once("error", (error) => resume(Effect.fail(new ListenError({ message: error.message }))));
			server.listen(listen.port, listen.host, () => resume(Effect.void));
		}),
		// Not waited for: WebSockets keep the server open, and those are closed by the parts below this one.
		() =>
			Effect.sync(() => {
				server.close();
				server.closeAllConnections();
			}),
	);
	yield* Effect.logInfo(`OpenRadius listens on ${listen.host}:${listen.port} for ${gateway} and ${shell}`);
});
