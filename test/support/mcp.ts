// The gateway's MCP endpoint over plain requests, in the revision without sessions.

import type { App } from "./app.ts";
import { bodyOf, send } from "./http.ts";

const VERSION = "2026-07-28";

type Answer = { readonly status: number; readonly result: Record<string, unknown> | undefined };

export async function mcp(
	app: App,
	token: string | undefined,
	method: string,
	params: Record<string, unknown> = {},
): Promise<Answer> {
	const headers = {
		"content-type": "application/json",
		accept: "application/json, text/event-stream",
		"mcp-protocol-version": VERSION,
		"mcp-method": method,
		...(typeof params.name === "string" ? { "mcp-name": params.name } : {}),
		...(token === undefined ? {} : { authorization: `Bearer ${token}` }),
	};
	const meta = {
		"io.modelcontextprotocol/protocolVersion": VERSION,
		"io.modelcontextprotocol/clientInfo": { name: "test", version: "1" },
		"io.modelcontextprotocol/clientCapabilities": {},
	};
	const body = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: meta } }));
	const response = await send(app, app.gateway, { method: "POST", path: "/mcp", headers, body });
	const text = String(await bodyOf(response));
	const data = /^data: (.+)$/m.exec(text)?.[1] ?? text;
	const parsed = JSON.parse(data) as { result?: Record<string, unknown>; error?: unknown };
	if (parsed.result === undefined && response.statusCode === 200) throw new Error(text);
	return { status: response.statusCode!, result: parsed.result };
}

export async function listTools(app: App, token: string): Promise<string[]> {
	const { result } = await mcp(app, token, "tools/list");
	return ((result?.tools ?? []) as { name: string }[]).map(({ name }) => name);
}

/** What tool `name` answers, or an error with what it says. */
export async function callTool(app: App, token: string, name: string, args: object = {}): Promise<unknown> {
	const { result } = await mcp(app, token, "tools/call", { name, arguments: args });
	const { isError, structuredContent, content } = result as {
		isError?: boolean;
		structuredContent?: unknown;
		content: { text: string }[];
	};
	if (isError) throw new Error(content[0]?.text);
	return structuredContent;
}
