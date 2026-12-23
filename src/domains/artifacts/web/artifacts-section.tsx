import { useHold, useWatch } from "@earendil-works/chord/react";
import { DescriptionIcon } from "@earendil-works/elanor-icons-react";
import { linkTo } from "../../../platform/web/routes.ts";
import { Row, Rows, Titled } from "../../../platform/web/rows.tsx";
import { ago } from "../../../platform/web/time.ts";
import { Artifacts, type ListedArtifact } from "../contract.ts";
import { AUDIENCE } from "./audience.ts";

function about({ visibility, mine, owner, updatedAt }: ListedArtifact): string {
	const whose = mine ? AUDIENCE[visibility] : `By ${owner}`;
	return `${whose} · updated ${ago(updatedAt)}`;
}

/** What agents published for this person; nothing while there is none. */
export function ArtifactsSection() {
	const artifacts = useWatch(useHold(Artifacts, {})?.artifacts) ?? [];
	if (artifacts.length === 0) return null;
	return (
		<Titled title="Artifacts" text="Pages that agents published.">
			<Rows empty="">
				{artifacts.map((artifact) => (
					<Row
						key={artifact.id}
						icon={<DescriptionIcon />}
						title={artifact.title}
						text={about(artifact)}
						link={linkTo(`/artifact/${artifact.id}`)}
					/>
				))}
			</Rows>
		</Titled>
	);
}
