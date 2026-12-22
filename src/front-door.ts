// The HTTP server: one port, told apart by host name. The gateway's API, the shell and the tunnel origins share
// nothing but this.

import { createServer, type IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { NodeHttpServer } from "@effect/platform-node";
import { Data, Effect, Layer } from "effect";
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
	const { gateway, shell, listen } = yield* Settings;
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
		// An upload through the relay takes as long as it takes; its progress is the relay's to follow.
		requestTimeout: 0,
	});
	server.on("request", (request, response) => {
		response.on("error", () => response.destroy());
		const host = request.headers.host ?? "";
		request.headers[ADDRESS_HEADER] = clientAddress(request);
		const artifact = artifacts.artifactAt(host);
		if (artifact !== undefined) artifacts.request(request, response, artifact);
		else if (tunnel.serves(host)) tunnel.request(request, response);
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
