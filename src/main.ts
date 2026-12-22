// The command: runs the server, or prints a one-time link for the owner.

import { existsSync } from "node:fs";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { accountsLayer, serverLayer } from "./app.ts";
import { Accounts } from "./domains/accounts/index.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const serve = Command.make("serve", {}, () => Layer.launch(serverLayer(process.env))).pipe(
	Command.withDescription("Run the server"),
);

const link = Command.make("link", {}, () =>
	Effect.gen(function* () {
		yield* Console.log((yield* Accounts).signInLink());
	}).pipe(Effect.provide(accountsLayer(process.env))),
).pipe(
	Command.withDescription(
		"Print a one-time link, valid for 30 minutes: it makes the owner's account, or signs the owner in on another device",
	),
);

Command.make("openradius").pipe(
	Command.withSubcommands([serve, link]),
	Command.run({ version: "0.0.0" }),
	Effect.provide(NodeServices.layer),
	NodeRuntime.runMain,
);
