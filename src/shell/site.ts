// The shell's host over HTTP: Better Auth's routes, the built web app, and its one page for every other address.

import { readdirSync, readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { toNodeHandler } from "better-auth/node";
import { Context, Data, Effect, Layer } from "effect";
import { Accounts, AUTH_PATH } from "../domains/accounts/index.ts";
import { Settings } from "../platform/settings.ts";

const BUILT = fileURLToPath(new URL("../../dist/web", import.meta.url));

const TYPES: Readonly<Record<string, string>> = {
	".js": "text/javascript; charset=utf-8",
	".css": "text/css; charset=utf-8",
	".svg": "image/svg+xml",
	".png": "image/png",
	".ico": "image/x-icon",
	".woff2": "font/woff2",
	".webmanifest": "application/manifest+json",
};

/** The largest body Better Auth's routes get: a passkey's answer is a few KB. */
const AUTH_BODY_MAX = 64 * 1024;

export class NotBuilt extends Data.TaggedError("NotBuilt")<{ readonly message: string }> {}

export class Site extends Context.Service<
	Site,
	{ readonly request: (request: IncomingMessage, response: ServerResponse) => void }
>()("openradius/shell/Site") {
	static readonly layer = Layer.effect(
		Site,
		Effect.gen(function* () {
			const { shell, gateway, tunnel, google } = yield* Settings;
			const auth = toNodeHandler((yield* Accounts).auth);
			const { files, html } = yield* Effect.try({
				try: () => {
					const names = readdirSync(BUILT, { recursive: true, withFileTypes: true });
					// Only what a page is made of, whatever else lands there.
					const paths = names
						.filter((entry) => entry.isFile() && extname(entry.name) in TYPES)
						.map((entry) => join(entry.parentPath, entry.name));
					return {
						files: new Map(paths.map((path) => [path.slice(BUILT.length), readFileSync(path)])),
						html: readFileSync(join(BUILT, "index.html"), "utf8").replace(
							"<!-- google -->",
							google === undefined ? "" : '<meta name="openradius-google" content="" />',
						),
					};
				},
				catch: () => new NotBuilt({ message: "The web app is not built: run `npm run build` first" }),
			});
			const tunnels = `${tunnel.scheme}//*.${tunnel.suffix}`;
			const pageHeaders = {
				"content-type": "text/html; charset=utf-8",
				"cache-control": "no-cache",
				// Some addresses hold a code; none leaves this origin. The origin itself does: tunnel origins know by it that a
				// request is from this app, and not from another page of the same site.
				"referrer-policy": "strict-origin-when-cross-origin",
				"x-content-type-options": "nosniff",
				"content-security-policy": [
					"default-src 'none'",
					"script-src 'self'",
					"style-src 'self'",
					"font-src 'self'",
					"img-src 'self' data:",
					"manifest-src 'self'",
					`connect-src 'self' ${shell.replace(/^http/, "ws")} ${tunnels}`,
					`frame-src ${tunnels} ${gateway}`,
					"frame-ancestors 'none'",
					"base-uri 'none'",
					"form-action 'self'",
				].join("; "),
				"permissions-policy": "publickey-credentials-get=(self), publickey-credentials-create=(self)",
			};

			return Site.of({
				request: (request, response) => {
					const { pathname } = new URL(request.url ?? "/", shell);
					if (pathname.startsWith(`${AUTH_PATH}/`)) {
						const length = request.headers["content-length"];
						const bodiless = request.headers["transfer-encoding"] === undefined;
						if (!bodiless || Number(length ?? 0) > AUTH_BODY_MAX) return void response.writeHead(413).end();
						return void auth(request, response);
					}
					if (request.method !== "GET" && request.method !== "HEAD") return void response.writeHead(405).end();
					const file = files.get(pathname);
					if (file === undefined || pathname === "/index.html") {
						return void response.writeHead(200, pageHeaders).end(html);
					}
					response.writeHead(200, {
						"content-type": TYPES[extname(pathname)] ?? "application/octet-stream",
						// The build names a file after its content; the few with a name of their own may change.
						"cache-control": pathname.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache",
						"x-content-type-options": "nosniff",
						"cross-origin-resource-policy": "same-origin",
					});
					response.end(file);
				},
			});
		}),
	);
}
