// Artifacts in the web app, live.

import { arr, bool, int, method, nul, obj, oneOf, remote, type Static, str, union } from "@earendil-works/chord";
import { Server } from "../../platform/chord.ts";

const Visibility = oneOf("private", "organization", "public");

export const ListedArtifact = obj({
	id: str(),
	title: str(),
	/** Who sees it: its maker alone, everyone with an account here, or anyone with `link`. */
	visibility: Visibility,
	/** Where people find it. */
	link: str(),
	mine: bool(),
	/** Who made it. */
	owner: str(),
	/** The versions there are: from `oldest` to `latest`. */
	oldest: int(),
	latest: int(),
	updatedAt: int(),
	expiresAt: int(),
});

export type ListedArtifact = Static<typeof ListedArtifact>;

const Id = str({ max: 64 });

export const Artifacts = remote("openradius.artifacts", {
	version: 1,
	params: {},
	hostAddress: () => Server(),
	state: { artifacts: arr(ListedArtifact) },
	methods: {
		/** An address that shows a version for a minute (`null`: there is none to see). */
		open: method(obj({ id: Id, version: int() }), union([str(), nul()])),
		/** Changes who sees one of the person's own. */
		show: method(obj({ id: Id, to: Visibility })),
		remove: method(obj({ id: Id })),
	},
});
