// What agents may ask of the directory. They read: removing, renaming and opening a Pi stay with people, and an answer
// that opens one would be a key to it.

import { Effect, Layer, Schema } from "effect";
import { McpServer, Tool, Toolkit } from "effect/ai";
import { Caller } from "../tokens/index.ts";
import { Directory } from "./directory.ts";

const listServers = Tool.make("pi_servers_list", {
	description:
		"List the Pis and machines of the person this Pi is signed in as, and those others share with them, with whether each is online.",
	parameters: Schema.Struct({
		kind: Schema.optionalKey(
			Schema.Literals(["pi", "env"]).annotate({ description: "Only Pis (`pi`) or only machines (`env`)." }),
		),
	}),
	success: Schema.Struct({
		servers: Schema.Array(
			Schema.Struct({
				serverId: Schema.String,
				kind: Schema.Literals(["pi", "env"]),
				name: Schema.String,
				status: Schema.Literals(["online", "offline"]),
				lastSeenAt: Schema.String,
				shared: Schema.Boolean.annotate({ description: "Another person's, who shares it." }),
			}),
		),
	}),
	dependencies: [Caller],
}).annotate(Tool.Readonly, true);

const toolkit = Toolkit.make(listServers);

export const directoryTools = McpServer.registerToolkit(toolkit).pipe(
	Layer.effectDiscard,
	Layer.provide(
		toolkit.toLayer(
			Effect.map(Directory, (directory) => ({
				pi_servers_list: ({ kind }) =>
					Effect.map(Caller, ({ person }) => ({
						servers: directory
							.listFor(person)
							.filter((row) => kind === undefined || row.kind === kind)
							.map((row) => ({
								serverId: row.id,
								kind: row.kind,
								name: row.name,
								status: row.online ? ("online" as const) : ("offline" as const),
								lastSeenAt: new Date(row.online ? Date.now() : row.seenAt).toISOString(),
								shared: row.shared,
							})),
					})),
			})),
		),
	),
);
