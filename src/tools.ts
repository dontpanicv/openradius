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
	// The one without sessions, and no older: a session ends with this server, and a Pi would find out by a failed call
	// and keep the tools it knew. So it keeps a stream open instead, and asks for the tools again after each restart.
	protocols: [McpProtocol.v2026_07_28],
	registrations: Layer.mergeAll(directoryTools, rosterTools, searchTools, artifactTools),
}).pipe(Layer.provide(callers.layer));
