// The origins artifacts are shown on, `art--<id>` under the tunnel's name: apart from the web app, from every Pi and
// from each other, since what they run was written by an agent.
//
// They hold no cookies and answer to none. The web app opens one in a frame with a ticket, good once and for a minute;
// the answer is sandboxed, so its scripts have no origin at all, and reach nothing but files that anyone may load. A
// public one opens at its origin as it is, for anyone who knows the address: 96 random bits, listed nowhere.

import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { Context, Effect, Layer } from "effect";
import { attemptKey, clientAddress } from "../../platform/api.ts";
import { AttemptLimit, ExpiringMap } from "../../platform/limits.ts";
import { newSecret } from "../../platform/random.ts";
import { Settings } from "../../platform/settings.ts";
import { originOf } from "../relay/index.ts";
import { Artifacts } from "./artifacts.ts";
import type { Visibility } from "./schema.ts";

const TICKET_MS = 60_000;

type Ticket = { readonly person: string; readonly id: string; readonly version: number | undefined };

/** How many public pages one network opens in a minute. */
const VISITS = 120;
const MINUTE = 60_000;

type PagesShape = {
	/** Where people find the artifact: its own origin when it is public, the web app's page otherwise. */
	readonly linkTo: (artifact: { readonly id: string; readonly visibility: Visibility }) => string;
	/** An address that shows `person` an artifact once, within a minute; `undefined` when they may not see it. */
	readonly open: (person: string, id: string, version?: number) => string | undefined;
	/** The artifact whose origin `host` is. */
	readonly artifactAt: (host: string) => string | undefined;
	readonly request: (request: IncomingMessage, response: ServerResponse, id: string) => void;
};

/** What every artifact may do: run, and open other pages in new tabs. */
const SANDBOX =
	"sandbox allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox";

const NOTHING_ELSE = ["default-src 'none'", "base-uri 'none'", "form-action 'none'", SANDBOX];

/** A page of HTML: scripts, styles and pictures of its own or from anywhere, and no requests beyond those. */
const HTML_POLICY = [
	...NOTHING_ELSE,
	"script-src 'unsafe-inline' 'unsafe-eval' https: blob:",
	"style-src 'unsafe-inline' https:",
	"font-src https: data:",
	"img-src https: data: blob:",
	"media-src https: data: blob:",
	"worker-src blob:",
	"connect-src data: blob:",
];

export class ArtifactPages extends Context.Service<ArtifactPages, PagesShape>()("openradius/artifacts/ArtifactPages") {
	static readonly layer = Layer.effect(
		ArtifactPages,
		Effect.gen(function* () {
			const settings = yield* Settings;
			const artifacts = yield* Artifacts;
			const { shell, tunnel } = settings;
			const tickets = new ExpiringMap<Ticket>(TICKET_MS);
			const suffix = `.${tunnel.suffix}`;
			const framed = `frame-ancestors ${shell}`;
			const visits = new AttemptLimit(VISITS, MINUTE);
			const origin = (id: string) => originOf(settings, `art--${id}`);

			const headers = (type: string, policy: readonly string[]) => ({
				"content-type": `${type}; charset=utf-8`,
				"content-security-policy": [...policy, framed].join("; "),
				"cache-control": "private, no-store",
				"referrer-policy": "no-referrer",
				"x-content-type-options": "nosniff",
				"cross-origin-resource-policy": "same-origin",
				// Public is for whom the link is given to, not for search engines.
				"x-robots-tag": "noindex, nofollow",
			});

			return ArtifactPages.of({
				linkTo: ({ id, visibility }) => (visibility === "public" ? `${origin(id)}/` : `${shell}/artifact/${id}`),
				open: (person, id, version) => {
					if (artifacts.find(person, id) === undefined) return undefined;
					const ticket = newSecret();
					tickets.set(ticket, { person, id, version });
					return `${origin(id)}/?ticket=${ticket}`;
				},
				artifactAt: (host) => (host.endsWith(suffix) ? HOST.exec(host.slice(0, -suffix.length))?.[1] : undefined),
				request: (request, response, id) => {
					if (request.method !== "GET" && request.method !== "HEAD") return void response.writeHead(405).end();
					const { pathname, searchParams } = new URL(request.url ?? "/", "http://artifact");
					const ticket = pathname === "/" ? tickets.take(searchParams.get("ticket") ?? "") : undefined;
					const shown = ticket?.id === id ? artifacts.read(ticket.person, id, ticket.version) : undefined;
					const open = shown === undefined && pathname === "/" ? artifacts.readPublic(id) : undefined;
					if (open !== undefined && visits.take(attemptKey(clientAddress(request))) > 0) {
						return void response
							.writeHead(429, headers("text/plain", NOTHING_ELSE))
							.end("Too many visits. Wait a minute.\n");
					}
					const found = shown ?? open;
					if (found === undefined) {
						// Someone at this address by itself: the web app shows it to them, if they may see it.
						if (pathname === "/" && request.headers["sec-fetch-dest"] === "document") {
							return void response.writeHead(302, { location: `${shell}/artifact/${id}` }).end();
						}
						return void response.writeHead(404, headers("text/plain", NOTHING_ELSE)).end("There is nothing here.\n");
					}
					if (found.type === "text/html") {
						return void response.writeHead(200, headers("text/html", HTML_POLICY)).end(found.content);
					}
					response
						.writeHead(200, headers("text/html", MARKDOWN_POLICY))
						.end(markdownPage(found.content, open?.title ?? "Artifact"));
				},
			});
		}),
	);
}

const HOST = /^art--([0-9a-f]{24})$/;

/**
 * Markdown is made into a page in the reader's browser: a text that takes long to read takes the reader's time, not the
 * relay's. The two scripts here are the only ones that run, so HTML within the text stays without any.
 */
const LIBRARY = readFileSync(new URL("./marked.umd.js", import.meta.resolve("marked")), "utf8");

const DRAW = `
const text = JSON.parse(document.getElementById("text").textContent);
const main = document.querySelector("main");
main.innerHTML = marked.parse(text, { gfm: true });
for (const link of main.querySelectorAll("a[href]")) {
	if (link.getAttribute("href").startsWith("#")) continue;
	link.target = "_blank";
	link.rel = "noopener noreferrer";
}
const used = new Set();
for (const heading of main.querySelectorAll("h1, h2, h3, h4, h5, h6")) {
	const slug = heading.textContent.trim().toLowerCase().replace(/[^\\p{L}\\p{N} _-]/gu, "").replace(/ /g, "-");
	let id = slug;
	for (let next = 1; used.has(id); next++) id = slug + "-" + next;
	used.add(id);
	heading.id = id;
}
`;

const STYLE = `
:root { color-scheme: light dark; font: 1rem/1.6 system-ui, sans-serif; }
body { margin: 0; }
main { max-width: 46rem; margin: 0 auto; padding: 2rem 1.25rem 4rem; overflow-wrap: break-word; }
h1, h2, h3, h4 { line-height: 1.25; margin: 2em 0 0.6em; }
h1:first-child, h2:first-child { margin-top: 0; }
img { max-width: 100%; height: auto; }
pre { overflow-x: auto; padding: 0.9rem 1rem; border-radius: 0.4rem; background: rgb(127 127 127 / 0.14); }
code { font: 0.9em ui-monospace, monospace; }
:not(pre) > code { padding: 0.1em 0.3em; border-radius: 0.25rem; background: rgb(127 127 127 / 0.14); }
blockquote { margin: 1em 0; padding-inline-start: 1rem; border-inline-start: 0.2rem solid rgb(127 127 127 / 0.5); }
table { display: block; overflow-x: auto; border-collapse: collapse; }
th, td { padding: 0.4rem 0.75rem; border: 1px solid rgb(127 127 127 / 0.4); text-align: start; }
hr { border: 0; border-top: 1px solid rgb(127 127 127 / 0.4); margin: 2rem 0; }
`;

const hashed = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

const MARKDOWN_POLICY = [
	...NOTHING_ELSE,
	`script-src ${hashed(LIBRARY)} ${hashed(DRAW)}`,
	`style-src ${hashed(STYLE)}`,
	"img-src https: data:",
];

const ESCAPED: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;" };

function markdownPage(text: string, title: string): string {
	return (
		`<!doctype html><html lang="en"><meta charset="utf-8"><title>${title.replace(/[&<>]/g, (character) => ESCAPED[character] ?? "")}</title>` +
		`<meta name="viewport" content="width=device-width, initial-scale=1"><style>${STYLE}</style><main></main>` +
		`<script type="application/json" id="text">${JSON.stringify(text).replaceAll("<", "\\u003c")}</script>` +
		`<script>${LIBRARY}</script><script>${DRAW}</script></html>`
	);
}
