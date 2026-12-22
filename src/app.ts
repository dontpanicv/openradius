// The server's parts put together.

import { Layer } from "effect";
import { Accounts } from "./domains/accounts/index.ts";
import { ArtifactPages, Artifacts } from "./domains/artifacts/index.ts";
import { Backups } from "./domains/backups/index.ts";
import { SignIns } from "./domains/connecting/index.ts";
import { Directory } from "./domains/directory/index.ts";
import { Relay } from "./domains/relay/index.ts";
import { Tokens } from "./domains/tokens/index.ts";
import { Cookies, Entries, Guests, Tunnel, Views } from "./domains/viewing/index.ts";
import { frontDoor } from "./front-door.ts";
import { Database } from "./platform/database.ts";
import { Settings } from "./platform/settings.ts";
import { ShellApi } from "./shell/api.ts";
import { Site } from "./shell/site.ts";

type Environment = Readonly<Record<string, string | undefined>>;

/** The accounts and what they stand on: enough for a one-time link. */
export const accountsLayer = (env: Environment) =>
	Accounts.layer.pipe(Layer.provideMerge(Database.layer), Layer.provideMerge(Settings.layer(env)));

/** The whole server, listening while the layer lives. */
export const serverLayer = (env: Environment) =>
	Layer.effectDiscard(frontDoor).pipe(
		Layer.provideMerge(Layer.mergeAll(ShellApi.layer, Site.layer, Tunnel.layer)),
		Layer.provideMerge(Entries.layer),
		Layer.provideMerge(Layer.mergeAll(Views.layer, Guests.layer, Cookies.layer)),
		Layer.provideMerge(Relay.layer),
		Layer.provideMerge(SignIns.layer),
		Layer.provideMerge(Directory.layer),
		Layer.provideMerge(Backups.layer),
		Layer.provideMerge(ArtifactPages.layer),
		Layer.provideMerge(Artifacts.layer),
		Layer.provideMerge(Tokens.layer),
		Layer.provideMerge(accountsLayer(env)),
	);
