// What passes between a browser and a Pi's page, and what never does.

import type { IncomingMessage } from "node:http";
import type { HeaderPairs } from "../relay/index.ts";

/** Meant for one connection only. */
const HOP_BY_HOP = new Set([
	"connection",
	"keep-alive",
	"proxy-authenticate",
	"proxy-authorization",
	"proxy-connection",
	"te",
	"trailer",
	"transfer-encoding",
	"upgrade",
	"expect",
]);

/** The relay's own names, both ways: only the relay says what they say. */
const RELAY_NAME = /^x-(radius|pi-radius|openradius)-/;

/** Where the browser is: a proxy's word, nothing a Pi needs. */
const ADDRESS_NAME = /^(forwarded|x-forwarded-.+|x-real-ip|via)$/;

/** `raw` (Node's flat list) as pairs, as they came. */
function pairsOf(raw: readonly string[]): [string, string][] {
	return Array.from({ length: raw.length / 2 }, (_, at) => [raw[at * 2]!, raw[at * 2 + 1]!]);
}

/** A request's headers for the Pi's page: no cookie, and the shell that may frame it. */
export function pageRequestHeaders(request: IncomingMessage, shell: string): HeaderPairs {
	const kept = pairsOf(request.rawHeaders).filter(([name]) => {
		const lower = name.toLowerCase();
		return !HOP_BY_HOP.has(lower) && !RELAY_NAME.test(lower) && !ADDRESS_NAME.test(lower) && lower !== "cookie";
	});
	return [...kept, ["x-radius-shell-origin", shell]];
}

/**
 * Answer headers a page keeps to itself: cookies (its origin has none but the relay's), what clears the whole domain's
 * site data, what moves its origin to another server.
 */
const PAGE_ANSWER_DROPPED = new Set(["set-cookie", "clear-site-data", "alt-svc"]);

/** The page's answer headers for the browser. */
export function pageAnswerHeaders(headers: HeaderPairs): HeaderPairs {
	return headers.filter(([name]) => {
		const lower = name.toLowerCase();
		return !HOP_BY_HOP.has(lower) && !RELAY_NAME.test(lower) && !PAGE_ANSWER_DROPPED.has(lower);
	});
}

/** The value of cookie `name`, if the browser sent exactly one. */
export function cookieOf(request: IncomingMessage, name: string): string | undefined {
	const values = (request.headers.cookie ?? "")
		.split(";")
		.map((pair) => pair.trim())
		.filter((pair) => pair.startsWith(`${name}=`))
		.map((pair) => pair.slice(name.length + 1));
	return values.length === 1 ? values[0] : undefined;
}

/** A page being loaded, in a tab or a frame, as the browser says it. */
export function isNavigation(request: IncomingMessage): boolean {
	const mode = request.headers["sec-fetch-mode"];
	const readsHtml = (request.headers.accept ?? "").includes("text/html");
	return request.method === "GET" && (mode === undefined ? readsHtml : mode === "navigate");
}

export function isFramed(request: IncomingMessage): boolean {
	return request.headers["sec-fetch-dest"] === "iframe";
}

/**
 * Whether a request to a Pi's page may use its view cookie. Every tunnel origin is the same site as every other, so
 * the browser sends the cookie along with requests a page on another one makes; only the page's own may have it.
 */
export function isOwnRequest(request: IncomingMessage, origin: string, upgrade: boolean): boolean {
	const from = request.headers.origin;
	if (from !== undefined && from !== origin) return false;
	const site = request.headers["sec-fetch-site"];
	const own = site === undefined || site === "same-origin" || site === "none";
	if (upgrade) return from === origin;
	return own || isNavigation(request);
}
