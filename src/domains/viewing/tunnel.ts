// The tunnel origins' front door: signs a browser in to one (`/__grant`, `/__join-link`), lets its requests through to
// the Pi or the forward's program, and sends one without a view to the shell.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { Context, Effect, Layer } from "effect";
import { attemptKey, clientAddress } from "../../platform/api.ts";
import { AttemptLimit } from "../../platform/limits.ts";
import { safeRoute } from "../../platform/route.ts";
import { Settings } from "../../platform/settings.ts";
import { isWebSocket, refuseUpgrade } from "../../platform/upgrades.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory } from "../directory/index.ts";
import { HEADERS_MAX, type HttpFailure, PATH_MAX, Relay, relayHttp, relaySocket, tunnelHost } from "../relay/index.ts";
import { Tokens } from "../tokens/index.ts";
import { Cookies } from "./cookies.ts";
import { Entries } from "./entry.ts";
import { isFramed, isNavigation, mayChangeWho } from "./fetch-site.ts";
import { Guests, PASS_MS } from "./guests.ts";
import { answerNotice, type Notice } from "./pages.ts";
import { VIEW_MS, Views } from "./views.ts";

type TunnelShape = {
	/** Whether `host` (with its port) is a tunnel origin's. */
	readonly serves: (host: string) => boolean;
	/** Answers `request`; `relayed` is called when the relay takes it, which then follows how its body comes. */
	readonly request: (request: IncomingMessage, response: ServerResponse, relayed: () => void) => void;
	readonly upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
};

const STATUS: Readonly<Record<HttpFailure, number>> = { busy: 503, refused: 403, failed: 502, timeout: 504 };

const WORDS: Readonly<Record<HttpFailure, string>> = {
	busy: "This computer has too many requests open. Try again in a moment.",
	refused: "This computer refused the request.",
	failed: "This computer could not answer. Trying again…",
	timeout: "This computer took too long to answer.",
};

/** The methods passed on. CONNECT never gets here, and TRACE would echo what the relay adds. */
const METHODS = new Set(["GET", "HEAD", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"]);

export class Tunnel extends Context.Service<Tunnel, TunnelShape>()("openradius/viewing/Tunnel") {
	static readonly layer = Layer.effect(
		Tunnel,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const relay = yield* Relay;
			const views = yield* Views;
			const guests = yield* Guests;
			const entries = yield* Entries;
			const cookies = yield* Cookies;
			const directory = yield* Directory;
			const accounts = yield* Accounts;
			const tokens = yield* Tokens;
			const { shell, gateway, tunnel } = settings;
			const [shellHost, gatewayHost] = [new URL(shell).host, new URL(gateway).host];
			const exchanges = new AttemptLimit(60, 60_000);

			// Whoever loses a view loses what it has open.
			accounts.onSessionEnd(relay.sweep);
			tokens.onRevoke(relay.sweep);
			const stop = directory.changes.listen(relay.sweep);
			const timer = setInterval(relay.sweep, 60_000);
			yield* Effect.addFinalizer(() =>
				Effect.sync(() => {
					stop();
					clearInterval(timer);
				}),
			);

			const notice = (response: ServerResponse, status: number, text: string, more: Partial<Notice> = {}) =>
				answerNotice(response, { status, text, framer: shell, ...more });

			/** Where a browser without a view goes: the gateway, which finds out whose origin this is. */
			const signIn = (request: IncomingMessage, response: ServerResponse) => {
				if (!isNavigation(request)) return notice(response, 401, "Sign in to open this page.");
				const url = new URL("/pi/forward", gateway);
				url.searchParams.set("host", request.headers.host ?? "");
				url.searchParams.set("path", request.url ?? "/");
				response.writeHead(302, { location: url.href, "cache-control": "no-store" }).end();
			};

			/** Exchanges the token in `query` for a cookie: a view's, or a pass's to the invite page. */
			const exchange = (
				request: IncomingMessage,
				response: ServerResponse,
				query: URLSearchParams,
				kind: "view" | "pass",
			) => {
				if (!mayChangeWho(request, shell)) return notice(response, 403, "Another page may not open this link.");
				// Counted after that: other pages must not use up what this browser may try.
				if (exchanges.take(attemptKey(clientAddress(request))) > 0) return notice(response, 429, "Too many attempts.");
				const [token, host] = [query.get("token") ?? "", request.headers.host ?? ""];
				const value = (kind === "view" ? views : guests).exchange(token, host);
				if (value === undefined) return notice(response, 403, "This link was used or has expired.");
				const cookie = cookies.set(kind, value, kind === "view" ? VIEW_MS : PASS_MS);
				const headers = { "set-cookie": cookie, "cache-control": "no-store" };
				const path = query.get("path");
				// The desktop app asks without a path and takes the cookie from a 204.
				if (path === null) response.writeHead(204, headers).end();
				else response.writeHead(302, { ...headers, location: safeRoute(path) ?? "/" }).end();
			};

			const leave = (request: IncomingMessage, response: ServerResponse) => {
				if (!mayChangeWho(request, shell)) return notice(response, 403, "Another page may not sign you out.");
				const [view, guest] = [cookies.read(request, "view"), cookies.read(request, "guest")];
				if (view !== undefined) views.leave(view);
				if (guest !== undefined) guests.leave(guest);
				const location = isFramed(request) ? `${gateway}/pi/forward` : shell;
				response.writeHead(302, { location, "set-cookie": [...cookies.clear], "cache-control": "no-store" }).end();
			};

			/** Why the relay takes no such request from anyone. */
			const malformed = (request: IncomingMessage): 400 | 405 | 414 | 431 | undefined => {
				const path = request.url ?? "";
				if (!METHODS.has(request.method ?? "")) return 405;
				if (!path.startsWith("/")) return 400;
				if (path.length > PATH_MAX) return 414;
				return request.rawHeaders.length / 2 > HEADERS_MAX - 8 ? 431 : undefined;
			};

			return Tunnel.of({
				// The web app and the gateway may lie beside the tunnel's names.
				serves: (host) => host.endsWith(`.${tunnel.suffix}`) && host !== shellHost && host !== gatewayHost,
				request: (request, response, relayed) => {
					const host = tunnelHost(settings, request.headers.host ?? "");
					if (host === undefined) return notice(response, 404, "There is nothing here.");
					const wrong = malformed(request);
					if (wrong !== undefined) return notice(response, wrong, "This request can't be passed on.");
					const { pathname, searchParams } = new URL(request.url ?? "/", "http://tunnel");
					if (host.kind !== "public" && request.method === "GET") {
						if (pathname === "/__grant") return exchange(request, response, searchParams, "view");
						if (pathname === "/__join-link") return exchange(request, response, searchParams, "pass");
						if (pathname === "/__leave") return leave(request, response);
					}
					const entry = entries.of(request, host, false);
					switch (entry.kind) {
						case "sign-in":
							return signIn(request, response);
						case "ended":
							return notice(response, 403, `Your access to this Pi has ended. Ask ${entry.owner} for a new link.`);
						case "foreign":
							return notice(response, 403, "Another page may not send requests here.");
						case "open": {
							const { opening, holder, link, answer } = entry;
							if (link === undefined) return notice(response, 503, "This computer is offline.", { again: true });
							const fail = (failure: HttpFailure) =>
								notice(response, STATUS[failure], WORDS[failure], failure === "failed" ? { again: true } : {});
							relayed();
							return relayHttp({ link, opening, holder, request, response, headers: answer, fail });
						}
					}
				},
				upgrade: (request, socket, head) => {
					const host = tunnelHost(settings, request.headers.host ?? "");
					if (host === undefined) return refuseUpgrade(socket, 404, "not_found");
					const wrong = malformed(request) ?? (isWebSocket(request) ? undefined : 400);
					if (wrong !== undefined) return refuseUpgrade(socket, wrong, "invalid_request");
					const entry = entries.of(request, host, true);
					if (entry.kind === "foreign") return refuseUpgrade(socket, 403, "foreign_origin");
					if (entry.kind !== "open") return refuseUpgrade(socket, 401, "not_signed_in");
					const { opening, holder, link } = entry;
					if (link === undefined) return refuseUpgrade(socket, 503, "offline");
					const fail = (failure: HttpFailure) => refuseUpgrade(socket, STATUS[failure], failure);
					relaySocket({ link, opening, holder, request, socket, head, fail });
				},
			});
		}),
	);
}
