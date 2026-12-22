// The few pages this server answers on origins it does not own the look of: a tunnel origin without its Pi, and the
// gateway's page in a frame. Each stands alone: no script but the one named, no request to anywhere.

import { createHash } from "node:crypto";
import type { ServerResponse } from "node:http";
import { HttpServerResponse } from "effect/http";

const STYLE =
	":root{color-scheme:light dark;font:1rem/1.5 system-ui,sans-serif}" +
	"body{display:grid;place-items:center;min-height:100dvh;margin:0;padding:1.5rem;box-sizing:border-box}" +
	"p{max-width:28rem;margin:0;text-align:center}";

const hashed = (text: string) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`;

export type Notice = {
	readonly status: number;
	readonly text: string;
	/** Loads the page again after a few seconds. */
	readonly again?: true;
	readonly script?: string;
	/** The origin that may frame it (none otherwise). */
	readonly framer: string;
};

const ESCAPED: Readonly<Record<string, string>> = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" };

/** The headers and the HTML of a page that says one thing. */
function page({ text, again, script, framer }: Notice) {
	const headers = {
		"content-type": "text/html; charset=utf-8",
		"cache-control": "no-store",
		"referrer-policy": "no-referrer",
		"x-content-type-options": "nosniff",
		"content-security-policy": [
			"default-src 'none'",
			`style-src ${hashed(STYLE)}`,
			`script-src ${script === undefined ? "'none'" : hashed(script)}`,
			`frame-ancestors ${framer}`,
			"base-uri 'none'",
			"form-action 'none'",
		].join("; "),
		...(again === undefined ? {} : { refresh: "5" }),
	};
	const html =
		`<!doctype html><html lang="en"><meta charset="utf-8"><title>OpenRadius</title>` +
		`<meta name="viewport" content="width=device-width, initial-scale=1"><style>${STYLE}</style>` +
		`<p>${text.replace(/[&<>"]/g, (character) => ESCAPED[character] ?? "")}</p>${script === undefined ? "" : `<script>${script}</script>`}</html>`;
	return { headers, html };
}

export function answerNotice(response: ServerResponse, notice: Notice): void {
	const { headers, html } = page(notice);
	response.writeHead(notice.status, headers).end(html);
}

/** The page a frame of the shell gets when its view is over: it tells the shell, which opens the Pi again. */
export function framedNotice(shell: string): HttpServerResponse.HttpServerResponse {
	const script = `parent.postMessage({channel:"openradius",type:"view-ended"},${JSON.stringify(shell)})`;
	const { headers, html } = page({ status: 200, text: "Signing in again…", script, framer: shell });
	return HttpServerResponse.text(html, { headers, contentType: headers["content-type"] });
}
