// The command: runs the server, prints a one-time link for the owner, or copies the database.

import { closeSync, existsSync, openSync, rmSync } from "node:fs";
import { backup as copyDatabase } from "node:sqlite";
import { NodeRuntime, NodeServices } from "@effect/platform-node";
import { Console, Effect, Layer } from "effect";
import { Argument, Command } from "effect/cli";
import { accountsLayer, serverLayer } from "./app.ts";
import { Accounts } from "./domains/accounts/index.ts";
import { Database } from "./platform/database.ts";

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

const backup = Command.make(
	"backup",
	{ file: Argument.String("file").pipe(Argument.withDescription("Where the copy goes: a file that isn't there yet")) },
	({ file }) =>
		Effect.gen(function* () {
			const { $client } = yield* Database;
			// Made first, for this user alone: nobody else reads it while it grows. One that is there already stays as it is.
			yield* Effect.try({
				try: () => closeSync(openSync(file, "wx", 0o600)),
				catch: (error) => {
					const taken = (error as NodeJS.ErrnoException).code === "EEXIST";
					return taken ? new Error(`${file} is there already`) : new Error(`${file} can't be written`);
				},
			});
			yield* Effect.tryPromise(() => copyDatabase($client, file)).pipe(
				Effect.onError(() => Effect.sync(() => rmSync(file, { force: true }))),
			);
			yield* Console.log(`Copied to ${file}. It holds what signs people and Pis in: keep it as safe as the server.`);
		}).pipe(Effect.provide(accountsLayer(process.env))),
).pipe(Command.withDescription("Copy the database, also while the server runs"));

Command.make("openradius").pipe(
	Command.withSubcommands([serve, link, backup]),
	Command.run({ version: "0.0.0" }),
	Effect.provide(NodeServices.layer),
	NodeRuntime.runMain,
);
