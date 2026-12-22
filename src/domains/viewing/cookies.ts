// The cookies this server keeps on a tunnel origin, each for that one host.

import type { IncomingMessage } from "node:http";
import { Context, Effect, Layer } from "effect";
import { Settings } from "../../platform/settings.ts";
import { cookieOf } from "./headers.ts";

/** `view`: a person signed in there. `guest`: someone who came by link. `pass`: on their way in by one. */
type Name = "view" | "guest" | "pass";

export class Cookies extends Context.Service<
	Cookies,
	{
		readonly read: (request: IncomingMessage, name: Name) => string | undefined;
		/** A `Set-Cookie` that keeps `value` for `ms`. */
		readonly set: (name: Name, value: string, ms: number) => string;
		/** The `Set-Cookie`s that clear them all. */
		readonly clear: readonly string[];
	}
>()("openradius/viewing/Cookies") {
	static readonly layer = Layer.effect(
		Cookies,
		Effect.map(Settings, ({ secure }) => {
			const full = (name: Name) => `${secure ? "__Host-" : ""}openradius.${name}`;
			const set = (name: Name, value: string, ms: number) =>
				`${full(name)}=${value}; Path=/; Max-Age=${ms / 1000}; HttpOnly; SameSite=Lax${secure ? "; Secure" : ""}`;
			return Cookies.of({
				read: (request, name) => cookieOf(request, full(name)),
				set,
				clear: [set("view", "", 0), set("guest", "", 0), set("pass", "", 0)],
			});
		}),
	);
}
