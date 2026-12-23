import { useHold, useWatch } from "@earendil-works/chord/react";
import { DeleteIcon, PersonIcon } from "@earendil-works/elanor-icons-react";
import { Button, CopyButton, IconButton, Text } from "@earendil-works/elanor-react";
import { useCallback, useState } from "react";
import { Confirm } from "../../../platform/web/confirm.tsx";
import { context, useAction } from "../../../platform/web/objects.ts";
import { Row, Rows, Titled } from "../../../platform/web/rows.tsx";
import { type ListedPerson, People } from "../contract.ts";

/** Who has an account on this server: its owner's to change, and nothing for anyone else. */
export function PeopleSection() {
	const object = useHold(People, {});
	const people = useWatch(object?.people) ?? [];
	const byLink = useWatch(object?.byLink);
	const [link, setLink] = useState<string>();
	const [removing, setRemoving] = useState<ListedPerson>();
	const add = useAction(useCallback(async () => setLink(await object?.add(context)), [object]));
	if (people.length === 0) return null;
	return (
		<Titled
			title="People"
			text="Each person has their own Pis. To share one of yours, give them a role in that Pi, and it appears in their list."
		>
			<Rows empty="">
				{people.map((person) => (
					<Row
						key={person.id}
						icon={<PersonIcon />}
						title={person.name}
						text={person.owner ? "Owner of this server" : "Member"}
						actions={
							person.owner ? null : (
								<IconButton aria-label={`Remove ${person.name}`} onClick={() => setRemoving(person)}>
									<DeleteIcon />
								</IconButton>
							)
						}
					/>
				))}
			</Rows>
			{byLink === false ? <Text>Who may have an account is in this server's settings.</Text> : null}
			{byLink !== true ? null : link === undefined ? (
				<Button hierarchy="secondary" pending={add.pending} onClick={() => void add.run()}>
					Add a person
				</Button>
			) : (
				<>
					<Text>Send them this link. It makes their account, once, within 30 minutes.</Text>
					<CopyButton value={link} aria-label="Copy link for a new person">
						Copy link
					</CopyButton>
				</>
			)}
			{add.failed ? <Text role="alert">That did not work. Try again.</Text> : null}
			<Confirm
				title={removing && `Remove ${removing.name}?`}
				text="Their account goes, with their Pis, machines and artifacts on this server. Nothing on their computers is deleted."
				action="Remove"
				confirmed={() => {
					if (removing) object?.remove({ id: removing.id }, context).catch(console.error);
				}}
				close={() => setRemoving(undefined)}
			/>
		</Titled>
	);
}
