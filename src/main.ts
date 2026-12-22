// The command: runs the server, or prints a one-time link for the owner.

import { existsSync } from "node:fs";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { Command } from "effect/cli";
import { Accounts } from "./domains/accounts/index.ts";
import { Directory } from "./domains/directory/index.ts";
import { Relay } from "./domains/relay/index.ts";
import { SignIns, Tokens } from "./domains/tokens/index.ts";
import { Tunnel, Views } from "./domains/viewing/index.ts";
import { frontDoor } from "./front-door.ts";
import { Database } from "./platform/database.ts";
import { Settings } from "./platform/settings.ts";
import { ShellApi } from "./shell/api.ts";
import { Site } from "./shell/site.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const people = Accounts.layer.pipe(Layer.provideMerge(Database.layer), Layer.provideMerge(Settings.layer(process.env)));

const everything = Layer.mergeAll(ShellApi.layer, Site.layer, Tunnel.layer).pipe(
	Layer.provideMerge(Views.layer),
	Layer.provideMerge(Relay.layer),
	Layer.provideMerge(Directory.layer),
	Layer.provideMerge(SignIns.layer),
	Layer.provideMerge(Tokens.layer),
	Layer.provideMerge(people),
);

const serve = Command.make("serve", {}, () =>
	Layer.launch(Layer.effectDiscard(frontDoor)).pipe(Effect.provide(everything)),
).pipe(Command.withDescription("Run the server"));

const link = Command.make("link", {}, () =>
	Effect.gen(function* () {
		yield* Console.log((yield* Accounts).signInLink());
	}).pipe(Effect.provide(people)),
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
