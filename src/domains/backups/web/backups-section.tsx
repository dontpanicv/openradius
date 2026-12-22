import { useHold, useWatch } from "@earendil-works/chord/react";
import { BackupIcon, DeleteIcon } from "@earendil-works/elanor-icons-react";
import { IconButton } from "@earendil-works/elanor-react";
import { useState } from "react";
import { Confirm } from "../../../platform/web/confirm.tsx";
import { context } from "../../../platform/web/objects.ts";
import { Row, Rows, Titled } from "../../../platform/web/rows.tsx";
import { ago } from "../../../platform/web/time.ts";
import { Backups } from "../contract.ts";

const size = new Intl.NumberFormat("en", { style: "unit", unit: "megabyte", maximumFractionDigits: 1 });

/** What this person's Pis backed up here; nothing while there is none. */
export function BackupsSection() {
	const object = useHold(Backups, {});
	const backups = useWatch(object?.backups);
	const [removing, setRemoving] = useState(false);
	if (backups === undefined || backups.sessions === 0) return null;
	const { sessions, bytes, at } = backups;
	return (
		<Titled title="Backups" text="What your Pis keep here, to make a new Pi from it.">
			<Rows empty="">
				<Row
					icon={<BackupIcon />}
					title={sessions === 1 ? "1 backup" : `${sessions} backups`}
					text={`${size.format(bytes / 1024 ** 2)} · last one ${at === null ? "unfinished" : ago(at)}`}
					actions={
						<IconButton aria-label="Delete all backups" onClick={() => setRemoving(true)}>
							<DeleteIcon />
						</IconButton>
					}
				/>
			</Rows>
			<Confirm
				title={removing ? "Delete all backups?" : undefined}
				text="Those of Pis that are gone can't be brought back. In a Pi that still backs up here, choose where backups go again to start anew."
				action="Delete"
				confirmed={() => void object?.remove({}, context).catch(console.error)}
				close={() => setRemoving(false)}
			/>
		</Titled>
	);
}
