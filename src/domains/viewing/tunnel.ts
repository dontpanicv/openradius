// The tunnel origins' front door: signs a browser in to one (`/__grant`), lets its requests through to the Pi, and
// sends one without a view to the shell.

import type { IncomingMessage, ServerResponse } from "node:http";
import type { Duplex } from "node:stream";
import { Context, Effect, Layer } from "effect";
import { clientAddress } from "../../platform/api.ts";
import { AttemptLimit } from "../../platform/limits.ts";
import { safeRoute } from "../../platform/route.ts";
import { Settings } from "../../platform/settings.ts";
import { refuseUpgrade } from "../../platform/upgrades.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory } from "../directory/index.ts";
import {
	HEADERS_MAX,
	type HttpFailure,
	type Opening,
	PATH_MAX,
	Relay,
	relayHttp,
	relaySocket,
	tunnelHost,
} from "../relay/index.ts";
import { Tokens } from "../tokens/index.ts";
import { cookieOf, isFramed, isNavigation, isOwnRequest, pageAnswerHeaders, pageRequestHeaders } from "./headers.ts";
import { answerNotice, type Notice } from "./pages.ts";
import { VIEW_MS, Views } from "./views.ts";

type TunnelShape = {
	/** Whether `host` (with its port) is a tunnel origin's. */
	readonly serves: (host: string) => boolean;
	readonly request: (request: IncomingMessage, response: ServerResponse) => void;
	readonly upgrade: (request: IncomingMessage, socket: Duplex, head: Buffer) => void;
};

const STATUS: Readonly<Record<HttpFailure, number>> = { busy: 503, refused: 403, failed: 502, timeout: 504 };

const WORDS: Readonly<Record<HttpFailure, string>> = {
	busy: "This Pi has too many requests open. Try again in a moment.",
	refused: "This Pi refused the request.",
	failed: "This Pi could not answer. Trying again…",
	timeout: "This Pi took too long to answer.",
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
			const directory = yield* Directory;
			const accounts = yield* Accounts;
			const tokens = yield* Tokens;
			const { shell, gateway, secure, tunnel } = settings;
			const cookie = secure ? "__Host-openradius.view" : "openradius.view";
			const setCookie = (value: string, seconds: number) =>
				`${cookie}=${value}; Path=/; Max-Age=${seconds}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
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

			const exchange = (request: IncomingMessage, response: ServerResponse, query: URLSearchParams) => {
				// Another site must not sign a browser in here as someone it chose.
				const foreign = request.headers["sec-fetch-site"] === "cross-site";
				if (exchanges.take(clientAddress(request)) > 0) return notice(response, 429, "Too many attempts.");
				const value = foreign ? undefined : views.exchange(query.get("token") ?? "", request.headers.host ?? "");
				if (value === undefined) return notice(response, 403, "This link was used or has expired.");
				const headers = { "set-cookie": setCookie(value, VIEW_MS / 1000), "cache-control": "no-store" };
				const path = query.get("path");
				// The desktop app asks without a path and takes the cookie from a 204.
				if (path === null) response.writeHead(204, headers).end();
				else response.writeHead(302, { ...headers, location: safeRoute(path) ?? "/" }).end();
			};

			const leave = (request: IncomingMessage, response: ServerResponse) => {
				const value = cookieOf(request, cookie);
				if (value !== undefined) views.leave(value);
				const location = isFramed(request) ? `${gateway}/pi/forward` : shell;
				const headers = { location, "set-cookie": setCookie("", 0), "cache-control": "no-store" };
				response.writeHead(302, headers).end();
			};

			/** What `request` may open: its server, and the view that lets it. */
			const viewed = (request: IncomingMessage) => {
				const host = request.headers.host ?? "";
				const value = cookieOf(request, cookie);
				const view = value === undefined ? undefined : views.find(value, host);
				const row = view && directory.byId(view.serverId);
				if (view === undefined || row === undefined) return undefined;
				const origin = `${tunnel.scheme}//${host}`;
				const opening: Opening = {
					principal: { kind: "user", id: view.userId, organization_id: accounts.organization.id },
					public_origin: origin,
					request: {
						method: request.method ?? "GET",
						path: request.url ?? "/",
						headers: pageRequestHeaders(request, shell),
					},
				};
				return { origin, opening, holder: { stands: () => views.stands(view) }, link: relay.link(row.id) };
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
				serves: (host) => host.endsWith(`.${tunnel.suffix}`),
				request: (request, response) => {
					const host = tunnelHost(settings, request.headers.host ?? "");
					if (host?.kind !== "page") return notice(response, 404, "There is nothing here.");
					const wrong = malformed(request);
					if (wrong !== undefined) return notice(response, wrong, "This request can't be passed on.");
					const url = new URL(request.url ?? "/", "http://tunnel");
					if (url.pathname === "/__grant") return exchange(request, response, url.searchParams);
					if (url.pathname === "/__leave") return leave(request, response);
					const seen = viewed(request);
					if (seen === undefined) return signIn(request, response);
					const { origin, opening, holder, link } = seen;
					if (!isOwnRequest(request, origin, false)) {
						return notice(response, 403, "Another page may not send requests here.");
					}
					if (link === undefined) return notice(response, 503, "This Pi is offline.", { again: true });
					relayHttp({
						link,
						opening,
						holder,
						request,
						response,
						headers: pageAnswerHeaders,
						fail: (failure) =>
							notice(response, STATUS[failure], WORDS[failure], failure === "failed" ? { again: true } : {}),
					});
				},
				upgrade: (request, socket, head) => {
					const wrong = malformed(request);
					if (wrong !== undefined) return refuseUpgrade(socket, wrong, "invalid_request");
					const seen = viewed(request);
					if (seen === undefined) return refuseUpgrade(socket, 401, "not_signed_in");
					const { origin, opening, holder, link } = seen;
					if (!isOwnRequest(request, origin, true)) return refuseUpgrade(socket, 403, "foreign_origin");
					if (link === undefined) return refuseUpgrade(socket, 503, "offline");
					const fail = (failure: HttpFailure) => refuseUpgrade(socket, STATUS[failure], failure);
					relaySocket({ link, opening, holder, request, socket, head, fail });
				},
			});
		}),
	);
}
