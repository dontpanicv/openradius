// Which page sent a request, as its browser says, and whether that page may use the view cookie that came with it.
//
// Every tunnel origin is the same site as every other and as the shell, so `SameSite` cookies go along with what any of
// them sends to any other: a stranger's public forward could post to the owner's private one, or to their Pi. So each
// request is judged by the page it is from.

import type { IncomingMessage } from "node:http";
import { type Tunnel, tunnelHost } from "../relay/index.ts";

/** A page being loaded, in a tab or a frame. */
export function isNavigation(request: IncomingMessage): boolean {
	const mode = request.headers["sec-fetch-mode"];
	const readsHtml = (request.headers.accept ?? "").includes("text/html");
	return request.method === "GET" && (mode === undefined ? readsHtml : mode === "navigate");
}

export function isFramed(request: IncomingMessage): boolean {
	return request.headers["sec-fetch-dest"] === "iframe";
}

/**
 * Whether a request may change who this browser is at its origin: sign it in by an address, or out. Such a request comes
 * from the origin itself, from `shell`, from no page at all or from a program that is no browser. Any other page could
 * sign people out, or in as someone it chose. A page can hide that it sent a request, but not say it was another.
 */
export function mayChangeWho(request: IncomingMessage, shell: string): boolean {
	const site = request.headers["sec-fetch-site"];
	if (site === undefined || site === "none" || site === "same-origin") return true;
	return site === "same-site" && (request.headers.origin ?? refererOrigin(request)) === shell;
}

/** Whether a request to a Pi's page at `origin` is from that page, or loads it. */
export function isOwnRequest(request: IncomingMessage, origin: string, upgrade: boolean): boolean {
	const from = request.headers.origin;
	if (upgrade) return from === origin;
	if (from !== undefined && from !== origin) return false;
	const site = request.headers["sec-fetch-site"];
	return site === undefined || site === "same-origin" || site === "none" || isNavigation(request);
}

/**
 * Whether a request with its owner's cookie to the private forward at `origin` may be passed on (pi-env's rules,
 * `packages/env/docs/agent.md` in Pi, "Forward proxy", and one more). From the forward itself and from the same
 * computer's other private forwards all may: a front end on one port talks to a back end on another. A WebSocket from
 * any other page may not. From another tunnel page nothing may but loading the page. From elsewhere all else may: it
 * comes without the cookie anyway, and sign-in services post back like this.
 */
export function mayUseForward(settings: Tunnel, request: IncomingMessage, origin: string, upgrade: boolean): boolean {
	const from = request.headers.origin ?? refererOrigin(request);
	if (from !== undefined && (from === origin || isSibling(settings, from, origin))) return true;
	if (upgrade) return request.headers.origin === undefined;
	const near = from !== undefined && isNear(settings, from);
	return (!near && request.headers["sec-fetch-site"] !== "same-site") || isNavigation(request);
}

/** Whether `from` is another private forward of the computer that `origin` is one of. */
function isSibling(settings: Tunnel, from: string, origin: string): boolean {
	const [one, other] = [from, origin].map((url) => URL.canParse(url) && tunnelHost(settings, new URL(url).host));
	return !!one && !!other && one.kind === "forward" && one.label === other.label;
}

/** Whether `from` is a page on any tunnel origin. */
function isNear({ tunnel }: Tunnel, from: string): boolean {
	return URL.canParse(from) && new URL(from).host.endsWith(`.${tunnel.suffix}`);
}

function refererOrigin(request: IncomingMessage): string | undefined {
	const { referer } = request.headers;
	return referer !== undefined && URL.canParse(referer) ? new URL(referer).origin : undefined;
}
