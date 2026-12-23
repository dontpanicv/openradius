// Who a tunnel request is from and what it may open: the owner or a person let in by their view, a guest by theirs,
// someone on an invite link by their pass (its invite page alone), anyone at a public forward.

import { randomUUID } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { Context, Effect, Layer } from "effect";
import { safeRoute } from "../../platform/route.ts";
import { Settings } from "../../platform/settings.ts";
import { Accounts } from "../accounts/index.ts";
import { Directory } from "../directory/index.ts";
import { type HeaderPairs, type Holder, type Opening, type Principal, Relay, type TunnelHost } from "../relay/index.ts";
import { Cookies } from "./cookies.ts";
import { isOwnRequest, mayUseForward } from "./fetch-site.ts";
import { GUEST_MS, Guests } from "./guests.ts";
import {
	forOnePerson,
	pageAnswerHeaders,
	pageRequestHeaders,
	programAnswerHeaders,
	programRequestHeaders,
} from "./headers.ts";
import { Views } from "./views.ts";

type HostLink = NonNullable<ReturnType<Relay["Service"]["link"]>>;

export type Entry =
	| {
			readonly kind: "open";
			readonly opening: Opening;
			/** Ends what is open once its right to be is gone. */
			readonly holder: Holder;
			/** The host it goes to (`undefined`: offline). */
			readonly link: HostLink | undefined;
			/** The answer's headers for the browser. */
			readonly answer: (headers: HeaderPairs) => HeaderPairs;
	  }
	/** Nothing here without signing in. */
	| { readonly kind: "sign-in" }
	/** A guest whose access the Pi took back; its owner's name. */
	| { readonly kind: "ended"; readonly owner: string }
	/** The page that sent it may not use the right that came with it. */
	| { readonly kind: "foreign" };

/** A public forward's visitor: its host ends their channels once it is private or closed. */
const ANYONE: Holder = { stands: () => true };

const ADMIT = "x-radius-admit";

export class Entries extends Context.Service<
	Entries,
	{ readonly of: (request: IncomingMessage, host: TunnelHost, upgrade: boolean) => Entry }
>()("openradius/viewing/Entries") {
	static readonly layer = Layer.effect(
		Entries,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const relay = yield* Relay;
			const views = yield* Views;
			const guests = yield* Guests;
			const directory = yield* Directory;
			const accounts = yield* Accounts;
			const cookies = yield* Cookies;
			const { shell, tunnel } = settings;

			/** `request` as the host reads it, its `headers` for the program there. */
			const asked = (request: IncomingMessage, headers: HeaderPairs) => ({
				public_origin: `${tunnel.scheme}//${request.headers.host}`,
				request: { method: request.method ?? "GET", path: request.url ?? "/", headers },
			});
			const user = (id: string) => ({ kind: "user", id, organization_id: accounts.organization.id }) as const;

			/** The view that comes with `request`, if it stands. */
			const viewOf = (request: IncomingMessage) => {
				const cookie = cookies.read(request, "view");
				return cookie === undefined ? undefined : views.find(cookie, request.headers.host ?? "");
			};

			/** Whether `request` stays under the invite page's prefix of `server`. */
			const isInvite = (request: IncomingMessage, server: string) => {
				const prefix = relay.link(server)?.facts.joinPrefix;
				const path = request.url ?? "";
				// Compared as it is: nothing in it may be read as another path further on.
				return prefix !== undefined && path.startsWith(prefix) && isPlain(path);
			};

			const forward = (request: IncomingMessage, host: TunnelHost & { forward: string }, upgrade: boolean): Entry => {
				const opening = { ...asked(request, programRequestHeaders(request)), forward: host.forward };
				if (host.kind === "public") {
					const row = directory.byLabel(host.label);
					const link = row && relay.link(row.id);
					return { kind: "open", opening, holder: ANYONE, link, answer: programAnswerHeaders };
				}
				const view = viewOf(request);
				if (view === undefined) return { kind: "sign-in" };
				if (!mayUseForward(settings, request, opening.public_origin, upgrade)) return { kind: "foreign" };
				return {
					kind: "open",
					opening: { ...opening, principal: user(view.userId) },
					holder: { stands: () => views.stands(view) },
					link: relay.link(view.serverId),
					answer: (headers) => forOnePerson(programAnswerHeaders(headers)),
				};
			};

			/** Who asks for the Pi's page, of whom, and what the browser is told besides the answer. */
			const visitor = (request: IncomingMessage): Visitor | Entry => {
				const host = request.headers.host ?? "";
				const passCookie = cookies.read(request, "pass");
				const held = passCookie === undefined ? undefined : guests.pass(passCookie, host);
				const pass = held !== undefined && isInvite(request, held.server) ? held : undefined;
				const passStands = () => passCookie !== undefined && guests.pass(passCookie, host) !== undefined;
				// Someone who just chose their account on a link comes as that, whoever this browser was before.
				if (pass?.joiner.kind === "person") {
					const principal = { ...user(pass.joiner.person), joining: true } as const;
					return { principal, server: pass.server, stands: passStands };
				}
				const view = viewOf(request);
				if (view !== undefined) {
					return { principal: user(view.userId), server: view.serverId, stands: () => views.stands(view) };
				}
				const guestCookie = cookies.read(request, "guest");
				const guest = guestCookie === undefined ? undefined : guests.find(guestCookie, host);
				if (guest !== undefined && guests.stands(guest)) {
					return {
						principal: { kind: "guest", id: guest.id },
						server: guest.serverId,
						stands: () => guests.stands(guest),
						told: () => (guests.renew(guest) ? [cookies.set("guest", guestCookie ?? "", GUEST_MS)] : []),
					};
				}
				if (pass !== undefined) {
					// The id they become a guest under, if the Pi's answer to this very request says so.
					const id = randomUUID();
					const admits = ([name, value]: readonly [string, string]) => name.toLowerCase() === ADMIT && value === id;
					return {
						principal: { kind: "joining", id },
						server: pass.server,
						stands: passStands,
						told: (answer) => {
							const cookie = answer.some(admits) ? guests.admit(id, pass) : undefined;
							return cookie === undefined ? [] : [cookies.set("guest", cookie, GUEST_MS)];
						},
					};
				}
				if (guest === undefined) return { kind: "sign-in" };
				const owner = accounts.person(directory.byId(guest.serverId)?.userId ?? "")?.name ?? "its owner";
				return { kind: "ended", owner };
			};

			return Entries.of({
				of: (request, host, upgrade) => {
					if (host.kind !== "page") return forward(request, host, upgrade);
					const found = visitor(request);
					if ("kind" in found) return found;
					const { principal, server, stands, told } = found;
					const opening = { principal, ...asked(request, pageRequestHeaders(request, shell)) };
					if (!isOwnRequest(request, opening.public_origin, upgrade)) return { kind: "foreign" };
					return {
						kind: "open",
						opening,
						holder: { stands },
						link: relay.link(server),
						answer: (headers) => [
							...forOnePerson(pageAnswerHeaders(headers)),
							...(told?.(headers) ?? []).map((cookie) => ["set-cookie", cookie] as const),
						],
					};
				},
			});
		}),
	);
}

type Visitor = {
	readonly principal: Principal;
	readonly server: string;
	readonly stands: () => boolean;
	/** Cookies set with the answer that has these headers. */
	readonly told?: (answer: HeaderPairs) => readonly string[];
};

/** Whether `path` can be read in one way only: no dot segments, no encoded separators. */
function isPlain(path: string): boolean {
	const [pathname = ""] = path.split("?");
	return safeRoute(path) !== undefined && !/%(2e|2f|5c|00)/i.test(pathname);
}
