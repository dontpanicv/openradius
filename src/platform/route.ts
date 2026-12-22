// A Pi's route as addresses carry it, shared by the server and the web app.

/** As long as the relay takes one. */
export const ROUTE_MAX = 8192;

/**
 * `route` when it is a path (with its query) that stays on the origin it is opened on: one leading `/`, nothing a
 * browser would read as another host or resolve away.
 */
export function safeRoute(route: string): string | undefined {
	if (route.length > ROUTE_MAX || !route.startsWith("/") || route.startsWith("//")) return undefined;
	const base = "http://route.invalid";
	if (!URL.canParse(base + route)) return undefined;
	const url = new URL(base + route);
	return url.origin === base && url.pathname + url.search + url.hash === route ? route : undefined;
}
