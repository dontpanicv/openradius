import { useHold, useWatch } from "@earendil-works/chord/react";
import { DnsIcon, LaptopMacIcon } from "@earendil-works/elanor-icons-react";
import { Button } from "@earendil-works/elanor-react";
import { context } from "../../../platform/web/objects.ts";
import { Row, Rows, Titled } from "../../../platform/web/rows.tsx";
import { ago } from "../../../platform/web/time.ts";
import { Connections } from "../contract.ts";

/** The sign-ins no Pi or machine in the list uses (`listed`: those of the list): one with remote access off, say. */
export function OtherConnectionsSection({ listed }: { listed: ReadonlySet<string> }) {
	const object = useHold(Connections, {});
	const others = (useWatch(object?.connections) ?? []).filter(({ id }) => !listed.has(id));
	if (others.length === 0) return null;
	return (
		<Titled title="Other sign-ins" text="Pis and machines that use your account but are not in the list above.">
			<Rows empty="">
				{others.map(({ id, kind, createdAt, seenAt }) => (
					<Row
						key={id}
						icon={kind === "pi" ? <LaptopMacIcon /> : <DnsIcon />}
						title={kind === "pi" ? "A Pi without remote access" : "A machine that never connected"}
						text={`Signed in ${ago(createdAt)}, seen ${ago(seenAt)}`}
						actions={
							<Button
								hierarchy="tertiary"
								density="compact"
								onClick={() => void object?.revoke({ id }, context).catch(console.error)}
							>
								Sign out
							</Button>
						}
					/>
				))}
			</Rows>
		</Titled>
	);
}
