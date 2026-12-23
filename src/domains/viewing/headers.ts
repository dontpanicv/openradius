// What passes between a browser and a tunnel origin's program, and what never does.
//
// A Pi's own page gets no cookies: who it is comes from the relay. A forward's program is somebody's dev server and
// gets those it set itself.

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

/** Where the browser is: a proxy's word, nothing a program needs. */
const ADDRESS_NAME =
	/^(via|(x-)?(original-)?forwarded(-.+)?|x-(real|remote|originating)-(ip|addr)|(.+-)?(client|connecting)-?ip(v6)?)$/;

/** This server's cookies, under both their names. */
const OWN_COOKIE = /^\s*(__Host-)?openradius\./i;

/** Node's flat list of headers as pairs, as they came. */
function pairsOf(request: IncomingMessage): [string, string][] {
	const raw = request.rawHeaders;
	return Array.from({ length: raw.length / 2 }, (_, at) => [raw[at * 2]!, raw[at * 2 + 1]!]);
}

function passes(name: string): boolean {
	const lower = name.toLowerCase();
	return !HOP_BY_HOP.has(lower) && !RELAY_NAME.test(lower) && !ADDRESS_NAME.test(lower);
}

/** A request's headers for the Pi's page: no cookie, and the shell that may frame it. */
export function pageRequestHeaders(request: IncomingMessage, shell: string): HeaderPairs {
	const kept = pairsOf(request).filter(([name]) => passes(name) && name.toLowerCase() !== "cookie");
	return [...kept, ["x-radius-shell-origin", shell]];
}

/** A request's headers for a forward's program: its own cookies stay. */
export function programRequestHeaders(request: IncomingMessage): HeaderPairs {
	return pairsOf(request).flatMap(([name, value]): [string, string][] => {
		if (!passes(name)) return [];
		if (name.toLowerCase() !== "cookie") return [[name, value]];
		const cookies = value.split(/;\s*/).filter((cookie) => !OWN_COOKIE.test(cookie));
		return cookies.length === 0 ? [] : [[name, cookies.join("; ")]];
	});
}

/**
 * Answers nobody passes on: they reach past the origin, to the whole domain's site data, to another server or to the
 * caches between here and the browser, which don't know who may see what.
 */
const FAR_REACHING = new Set([
	"clear-site-data",
	"alt-svc",
	"strict-transport-security",
	"cdn-cache-control",
	"cloudflare-cdn-cache-control",
	"surrogate-control",
]);

/** The answer's headers as a browser gets them from the Pi's page. */
export function pageAnswerHeaders(headers: HeaderPairs): HeaderPairs {
	return headers.filter(([name]) => {
		const lower = name.toLowerCase();
		return passes(name) && !FAR_REACHING.has(lower) && lower !== "set-cookie";
	});
}

/** The answer's headers as a browser gets them from a forward's program: its cookies kept to its own origin. */
export function programAnswerHeaders(headers: HeaderPairs): HeaderPairs {
	return headers.flatMap(([name, value]): [string, string][] => {
		const lower = name.toLowerCase();
		if (!passes(name) || FAR_REACHING.has(lower)) return [];
		if (lower !== "set-cookie") return [[name, value]];
		const cookie = ownCookie(value);
		return cookie === undefined ? [] : [[name, cookie]];
	});
}

/**
 * `Set-Cookie` value `value` for its host alone, read as browsers read it: spaces around names count for nothing.
 * Without `Domain` a cookie is its host's; with one it would go to every other forward and to the shell. One without a
 * name comes back as whatever its value says, this server's own cookies too, so it is dropped (`undefined`).
 */
function ownCookie(value: string): string | undefined {
	const [pair = "", ...attributes] = value.split(";").map((part) => part.trim());
	const name = pair.slice(0, Math.max(0, pair.indexOf("="))).trim();
	if (name === "" || OWN_COOKIE.test(name)) return undefined;
	const kept = attributes.filter((attribute) => attribute.split("=")[0]!.trim().toLowerCase() !== "domain");
	return [pair, ...kept].join("; ");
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

/**
 * An answer meant for one person, said so to every cache on its way: the browser's own may keep it as the program says,
 * a shared one may not.
 */
export function forOnePerson(headers: HeaderPairs): HeaderPairs {
	const isCaching = ([name]: readonly [string, string]) => name.toLowerCase() === "cache-control";
	const said = headers
		.filter(isCaching)
		.flatMap(([, value]) => value.split(","))
		.map((part) => part.trim())
		.filter((part) => part !== "" && !/^(public|private|s-maxage)\b/i.test(part));
	return [...headers.filter((pair) => !isCaching(pair)), ["cache-control", ["private", ...said].join(", ")]];
}
