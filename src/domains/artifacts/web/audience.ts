import type { ListedArtifact } from "../contract.ts";

/** Who sees an artifact, in words. */
export const AUDIENCE: Readonly<Record<ListedArtifact["visibility"], string>> = {
	private: "Only you",
	organization: "Everyone with an account here",
	public: "Anyone with the link",
};
