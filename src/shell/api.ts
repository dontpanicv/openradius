// The web app's API: one Chord host that serves every domain's objects to signed-in browsers over a WebSocket.

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { createHost, webSocketLink } from "@earendil-works/chord";
import { BACKGROUND_CONTEXT } from "@earendil-works/chord/context";
import { Context, Effect, Layer, Schedule } from "effect";
import { type WebSocket, WebSocketServer } from "ws";
import { Accounts, accountsFacet } from "../domains/accounts/index.ts";
import { artifactsFacet } from "../domains/artifacts/index.ts";
import { backupsFacet } from "../domains/backups/index.ts";
import { connectingFacet } from "../domains/connecting/index.ts";
import { directoryFacet } from "../domains/directory/index.ts";
import { viewingFacet } from "../domains/viewing/index.ts";
import { type Caller, Server } from "../platform/chord.ts";
import { Settings } from "../platform/settings.ts";
import { refuseUpgrade } from "../platform/upgrades.ts";

/** The web app's messages are small; nobody sends this server a large one. */
const MESSAGE_MAX = 256 * 1024;

export class ShellApi extends Context.Service<
	ShellApi,
	{ readonly upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void }
>()("openradius/shell/ShellApi") {
	static readonly layer = Layer.effect(
		ShellApi,
		Effect.gen(function* () {
			const { shell } = yield* Settings;
			const accounts = yield* Accounts;
			const run = Effect.runForkWith(yield* Effect.context());
			const report = (error: unknown) => run(Effect.logWarning("A web app object failed", error));
			const facets = yield* Effect.all({
				accounts: accountsFacet,
				artifacts: artifactsFacet,
				backups: backupsFacet,
				directory: directoryFacet,
				connecting: connectingFacet,
				viewing: viewingFacet,
			});
			const host = yield* Effect.acquireRelease(
				Effect.promise(async () => {
					const made = createHost<Caller>({
						address: Server(),
						principal: { kind: "server" },
						revokedBy: (caller) => (caller.kind === "person" ? [caller.session] : []),
						onError: report,
					});
					const plugins = Object.entries(facets).map(([name, facet]) => ({ name, facet }));
					await made.load(plugins, BACKGROUND_CONTEXT);
					return made;
				}),
				(made) => Effect.promise(() => made.close(BACKGROUND_CONTEXT)),
			);
			accounts.onSessionEnd((session) => host.revoke(session, BACKGROUND_CONTEXT));
			// A session that runs out says nothing: each open page's is looked at now and then.
			const live = new Map<WebSocket, string>();
			yield* Effect.sync(() => {
				for (const session of new Set(live.values())) {
					if (!accounts.sessionStands(session)) host.revoke(session, BACKGROUND_CONTEXT);
				}
			}).pipe(Effect.repeat(Schedule.spaced("1 minute")), Effect.forkScoped);
			const sockets = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: MESSAGE_MAX });

			return ShellApi.of({
				upgrade: (request, socket, head) => {
					socket.on("error", () => socket.destroy());
					if (request.url !== "/chord") return refuseUpgrade(socket, 404, "not_found");
					// Relayed pages are the same site: their requests carry this host's cookies, but not its origin.
					if (request.headers.origin !== shell) return refuseUpgrade(socket, 403, "foreign_origin");
					const headers = new Headers({ cookie: request.headers.cookie ?? "" });
					const accept = Effect.map(accounts.signedIn(headers), (signedIn) => {
						if (signedIn === undefined) return refuseUpgrade(socket, 401, "not_signed_in");
						const { person, session } = signedIn;
						sockets.handleUpgrade(request, socket, head, (open) => {
							open.once("close", () => live.delete(open));
							live.set(open, session);
							const principal: Caller = { kind: "person", id: person.id, session };
							host.accept(webSocketLink(open), { principal, admittedOrigin: shell }, BACKGROUND_CONTEXT);
						});
					});
					run(
						Effect.catchCause(accept, (cause) => {
							socket.destroy();
							return Effect.logWarning("A web app could not be connected", cause);
						}),
					);
				},
			});
		}),
	);
}
