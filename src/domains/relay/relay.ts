// The relay: every connected host, and the gateway's WebSocket endpoints they connect to.

import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { Context, Effect, Layer } from "effect";
import { WebSocketServer } from "ws";
import { AttemptLimit } from "../../platform/limits.ts";
import { Settings } from "../../platform/settings.ts";
import { isWebSocket, refuseUpgrade } from "../../platform/upgrades.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory, type ServerRow, serverName } from "../directory/index.ts";
import { type Bearer, bearerIn, Tokens } from "../tokens/index.ts";
import { HostLink } from "./host-link.ts";
import { originOf, templatesOf } from "./origins.ts";
import {
	CHANNEL_MESSAGE_MAX,
	CHANNEL_PROTOCOL,
	CLIENT_PROTOCOL,
	HOST_MESSAGE_MAX,
	HOST_PROTOCOLS,
	type HostProtocol,
} from "./protocol.ts";
import { relaySocket, type SocketFailure } from "./socket-channel.ts";

type RelayShape = {
	/** The host connected as `server` now. */
	readonly link: (server: string) => HostLink | undefined;
	/** Answers an upgrade on the gateway. */
	readonly upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
	/** Ends every channel whose holder may no longer have it. */
	readonly sweep: () => void;
};

const HOST_PATH = /^\/v1\/servers\/([0-9a-f-]{36})\/connect$/;
const CHANNEL_PATH = /^\/v1\/servers\/([0-9a-f-]{36})\/channels\/([0-9a-f-]{36})$/;
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** What a client's upgrade is refused with. */
const FAILED: Readonly<Record<SocketFailure, number>> = { busy: 503, refused: 403, failed: 502, timeout: 504 };

/** The client whose tokens connect a host of each protocol. */
const CLIENT = { pi: "pi-gateway", env: "pi-env" } as const;

export class Relay extends Context.Service<Relay, RelayShape>()("openradius/relay/Relay") {
	static readonly layer = Layer.effect(
		Relay,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const directory = yield* Directory;
			const { organization } = yield* Accounts;
			const tokens = yield* Tokens;
			const links = new Map<string, HostLink>();
			const connects = new AttemptLimit(60, 60_000);
			const answers = new WeakMap<IncomingMessage, Record<string, string>>();
			const hosts = new WebSocketServer({ noServer: true, perMessageDeflate: false, maxPayload: HOST_MESSAGE_MAX });
			const channels = new WebSocketServer({
				noServer: true,
				perMessageDeflate: false,
				maxPayload: CHANNEL_MESSAGE_MAX,
			});
			hosts.on("headers", (lines, request) => {
				for (const [name, value] of Object.entries(answers.get(request) ?? {})) lines.push(`${name}: ${value}`);
			});

			const connected = (link: HostLink) => {
				const { server } = link.facts;
				const before = links.get(server);
				links.set(server, link);
				before?.close(1012, "Server host replaced");
				directory.present(server, true);
			};
			const gone = (link: HostLink) => {
				const { server } = link.facts;
				if (links.get(server) !== link) return;
				links.delete(server);
				directory.present(server, false);
			};

			const host = (url: URL, id: string, bearer: Bearer, request: IncomingMessage, socket: Duplex, head: Buffer) => {
				const protocol = protocolsOf(request).find((offered): offered is HostProtocol => offered in HOST_PROTOCOLS);
				if (protocol === undefined) return refuseUpgrade(socket, 400, "unsupported_protocol");
				const kind = HOST_PROTOCOLS[protocol];
				// A machine's token names its machine; one without a name is a Pi's.
				const own = bearer.server === (kind === "env" ? id : null);
				if (!UUID.test(id) || bearer.client !== CLIENT[kind] || !own) return refuseUpgrade(socket, 403, "forbidden");
				// By the sign-in, not the id: anyone could use up what another's Pi may try.
				const wait = connects.take(bearer.grant);
				if (wait > 0) return refuseUpgrade(socket, 429, "rate_limited", { "retry-after": String(wait) });
				if (links.has(id) && url.searchParams.get("replace") !== "1") {
					return refuseUpgrade(socket, 409, "server_connected");
				}
				const name = serverName(url.searchParams.get("name") ?? "");
				const row = directory.arrive({ id, kind, person: bearer.person, grant: bearer.grant, name });
				if (row === "taken") return refuseUpgrade(socket, 403, "server_id_claimed");
				if (row === "too-many") return refuseUpgrade(socket, 403, "too_many_servers");
				answers.set(request, addressHeaders(settings, row));
				hosts.handleUpgrade(request, socket, head, (open) => {
					const tickets = url.searchParams.get("channel_tickets") === "1";
					const asked = url.searchParams.get("join_prefix") ?? "";
					const joinPrefix = kind === "pi" && /^(\/[\w-]+){1,4}\/$/.test(asked) ? asked : undefined;
					const link: HostLink = new HostLink(open, { server: id, grant: bearer.grant, tickets, joinPrefix }, () =>
						gone(link),
					);
					connected(link);
				});
			};

			/** A Pi's channel to one of its owner's machines. */
			const client = (id: string, bearer: Bearer, request: IncomingMessage, socket: Duplex, head: Buffer) => {
				const row = directory.byId(id);
				if (bearer.client !== "pi-gateway") return refuseUpgrade(socket, 403, "forbidden");
				if (row?.kind !== "env" || row.userId !== bearer.person) return refuseUpgrade(socket, 404, "not_found");
				const link = links.get(id);
				if (link === undefined) return refuseUpgrade(socket, 503, "offline");
				const principal = { kind: "user", id: bearer.person, organization_id: organization.id } as const;
				const stands = () => tokens.stands(bearer.grant) && directory.byId(id)?.userId === bearer.person;
				const fail = (failure: SocketFailure) => refuseUpgrade(socket, FAILED[failure], failure);
				relaySocket({ link, opening: { principal }, holder: { stands }, request, socket, head, fail });
			};

			const channel = (id: string, connection: string, request: IncomingMessage, socket: Duplex, head: Buffer) => {
				const ticket = request.headers["x-radius-channel-ticket"];
				const link = links.get(id);
				const byTicket = typeof ticket === "string";
				const owner = () => bearerIn(request.headers.authorization, tokens)?.grant === link?.facts.grant;
				if (link === undefined || (!byTicket && !owner())) return refuseUpgrade(socket, 401, "invalid_token");
				if (!protocolsOf(request).includes(CHANNEL_PROTOCOL)) return refuseUpgrade(socket, 400, "unsupported_protocol");
				const paired = link.take(connection, byTicket ? ticket : undefined);
				if (paired === undefined) return refuseUpgrade(socket, byTicket ? 401 : 404, "no_such_channel");
				channels.handleUpgrade(request, socket, head, paired);
			};

			tokens.onRevoke((grant) => {
				for (const link of links.values()) if (link.facts.grant === grant) link.close(1008, "Signed out");
			});
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					for (const link of [...links.values()]) {
						// Now, not once its socket closed: the database is closed by then.
						gone(link);
						link.close(1001, "Server stopping");
					}
				}),
			);

			return Relay.of({
				link: (server) => links.get(server),
				upgrade: (request, socket, head) => {
					if (!isWebSocket(request)) return refuseUpgrade(socket, 400, "invalid_request");
					socket.on("error", () => socket.destroy());
					const url = new URL(request.url ?? "/", "http://gateway");
					const [, server, connection] = CHANNEL_PATH.exec(url.pathname) ?? [];
					if (server !== undefined && connection !== undefined)
						return channel(server, connection, request, socket, head);
					const [, id] = HOST_PATH.exec(url.pathname) ?? [];
					if (id === undefined) return refuseUpgrade(socket, 404, "not_found");
					const bearer = bearerIn(request.headers.authorization, tokens);
					if (bearer === undefined) return refuseUpgrade(socket, 401, "invalid_token");
					if (protocolsOf(request).includes(CLIENT_PROTOCOL)) return client(id, bearer, request, socket, head);
					host(url, id, bearer, request, socket, head);
				},
				sweep: () => {
					for (const link of links.values()) link.sweep();
				},
			});
		}),
	);
}

function protocolsOf(request: IncomingMessage): string[] {
	return (request.headers["sec-websocket-protocol"] ?? "").split(",").map((offered) => offered.trim());
}

/** What the upgrade's answer names: the server's addresses here. */
function addressHeaders(settings: Settings["Service"], row: ServerRow): Record<string, string> {
	const forwards = templatesOf(settings, row.label);
	return {
		"x-radius-origin": originOf(settings, row.label),
		"x-radius-join-url": `${settings.shell}/j/${row.handle}`,
		"x-radius-forward-origin": forwards.owner,
		"x-radius-public-forward-origin": forwards.public,
	};
}
