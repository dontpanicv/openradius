// The MCP server at the gateway's `/mcp`: the tools of every domain. A Pi adds it by itself while its owner has "Add
// Radius tools to Pi" on, and names Radius's tools the same, so what agents know of those holds here.

import { Layer } from "effect";
import { McpProtocol, McpServer } from "effect/ai";
import { artifactTools } from "./domains/artifacts/index.ts";
import { directoryTools } from "./domains/directory/index.ts";
import { rosterTools } from "./domains/roster/index.ts";
import { searchTools } from "./domains/search/index.ts";
import { callers } from "./domains/tokens/index.ts";

export const toolRoutes = McpServer.layerHttp({
	name: "openradius",
	version: "1.0.0",
	path: "/mcp",
	protocols: [McpProtocol.v2026_07_28, McpProtocol.v2025_11_25, McpProtocol.v2025_06_18, McpProtocol.v2025_03_26],
	// A Pi keeps one; they are made again when one is gone.
	maxSessions: 1_000,
	allowSubscriptions: false,
	registrations: Layer.mergeAll(directoryTools, rosterTools, searchTools, artifactTools),
}).pipe(Layer.provide(callers.layer));
