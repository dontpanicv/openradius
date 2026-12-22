import { useHold, useWatch } from "@earendil-works/chord/react";
import { DeleteIcon, DnsIcon, LaptopMacIcon } from "@earendil-works/elanor-icons-react";
import { Button, IconButton, Modal, SkeletonText } from "@earendil-works/elanor-react";
import { useState } from "react";
import { context } from "../../../platform/web/objects.ts";
import { linkTo } from "../../../platform/web/routes.ts";
import { Row, Rows, Titled } from "../../../platform/web/rows.tsx";
import { ago } from "../../../platform/web/time.ts";
import { type ListedServer, Servers } from "../contract.ts";

/** The servers this person may open, live; `undefined` until the server answered. */
export function useServers(): readonly ListedServer[] | undefined {
	return useWatch(useHold(Servers, {})?.servers);
}

function standing({ online, seenAt, shared, owner }: ListedServer): string {
	const status = online ? "Online" : `Offline, last seen ${ago(seenAt)}`;
	return shared ? `${status} · shared by ${owner}` : status;
}

/** The lists of Pis and machines; `addressOf` says where a Pi opens. */
export function ServersSections({ addressOf }: { addressOf: (server: ListedServer) => string }) {
	const object = useHold(Servers, {});
	const servers = useWatch(object?.servers);
	const [removing, setRemoving] = useState<ListedServer>();
	if (servers === undefined) return <SkeletonText lines={3} />;
	const row = (server: ListedServer) => (
		<Row
			key={server.id}
			icon={server.kind === "pi" ? <LaptopMacIcon /> : <DnsIcon />}
			title={server.name}
			text={standing(server)}
			{...(server.kind === "pi" ? { link: linkTo(addressOf(server)) } : {})}
			actions={
				server.shared ? null : (
					<IconButton aria-label={`Remove ${server.name}`} onClick={() => setRemoving(server)}>
						<DeleteIcon />
					</IconButton>
				)
			}
		/>
	);
	const machines = servers.filter(({ kind }) => kind === "machine");
	return (
		<>
			<Titled title="Pis">
				<Rows empty="No Pi is connected yet. In Pi Roam, open Global → Radius, sign in, and turn on Remote access.">
					{servers.filter(({ kind }) => kind === "pi").map(row)}
				</Rows>
			</Titled>
			{machines.length === 0 ? null : (
				<Titled title="Machines">
					<Rows empty="">{machines.map(row)}</Rows>
				</Titled>
			)}
			<Modal.Root open={removing !== undefined} onOpenChange={(open) => (open ? undefined : setRemoving(undefined))}>
				<Modal.Portal>
					<Modal.Backdrop />
					<Modal.Viewport>
						<Modal.Popup>
							<Modal.Title>Remove {removing?.name}?</Modal.Title>
							<Modal.Description>
								It is signed out, and its address and links stop working. Nothing on the computer itself is deleted.
							</Modal.Description>
							<Modal.Actions>
								<Modal.Close
									render={<Button semantic="negative" />}
									onClick={() => {
										if (removing) object?.remove({ id: removing.id }, context).catch(console.error);
									}}
								>
									Remove
								</Modal.Close>
								<Modal.Close render={<Button hierarchy="secondary" />}>Cancel</Modal.Close>
							</Modal.Actions>
						</Modal.Popup>
					</Modal.Viewport>
				</Modal.Portal>
			</Modal.Root>
		</>
	);
}
