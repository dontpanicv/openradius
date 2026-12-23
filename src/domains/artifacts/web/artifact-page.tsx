import { useHold, useWatch } from "@earendil-works/chord/react";
import { ArrowBackIcon, CheckIcon, ExpandMoreIcon, MoreHorizIcon } from "@earendil-works/elanor-icons-react";
import { Button, CopyButton, IconButton, Menu } from "@earendil-works/elanor-react";
import { useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { Confirm } from "../../../platform/web/confirm.tsx";
import { context } from "../../../platform/web/objects.ts";
import { go, linkTo } from "../../../platform/web/routes.ts";
import { ago } from "../../../platform/web/time.ts";
import { Artifacts, type ListedArtifact } from "../contract.ts";
import styles from "./artifact-page.module.css";
import { AUDIENCE } from "./audience.ts";

/** One artifact: its page in a frame of its own origin, and above it whose it is, its versions, and who sees it. */
export function ArtifactPage({ id }: { id: string }) {
	const object = useHold(Artifacts, {});
	const artifacts = useWatch(object?.artifacts);
	const artifact = artifacts?.find((one) => one.id === id);
	const [chosen, setChosen] = useState<number>();
	const [removing, setRemoving] = useState(false);
	const version = chosen ?? artifact?.latest;

	useEffect(() => {
		if (artifact !== undefined) document.title = artifact.title;
		return () => {
			document.title = "OpenRadius";
		};
	}, [artifact]);

	if (artifacts === undefined) return null;
	if (artifact === undefined || version === undefined) {
		return (
			<Centered
				title="You can't open this artifact"
				text="It was deleted, its time ran out, or it isn't shared with you."
			>
				<Button render={<a {...linkTo("/")} />} nativeButton={false}>
					Go to the start
				</Button>
			</Centered>
		);
	}
	const numbers = Array.from({ length: artifact.latest - artifact.oldest + 1 }, (_, at) => artifact.latest - at);
	return (
		<div className={styles.page}>
			<header className={styles.bar}>
				<IconButton aria-label="Back" render={<a {...linkTo("/")} />} nativeButton={false}>
					<ArrowBackIcon />
				</IconButton>
				<div className={styles.about}>
					<h1 className={styles.title}>{artifact.title}</h1>
					<span className={styles.text}>{standing(artifact)}</span>
				</div>
				<Menu.Root>
					<Menu.Trigger render={<Button hierarchy="tertiary" density="compact" iconEnd={<ExpandMoreIcon />} />}>
						{`Version ${version}`}
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner align="end">
							<Menu.Popup>
								{numbers.map((number) => (
									<Menu.Item
										key={number}
										disabled={number === version}
										onClick={() => setChosen(number === artifact.latest ? undefined : number)}
									>
										{number === artifact.latest ? `Version ${number}, the newest` : `Version ${number}`}
									</Menu.Item>
								))}
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
				{artifact.visibility === "public" ? (
					<CopyButton value={artifact.link} aria-label="Copy the public link">
						Copy link
					</CopyButton>
				) : null}
				{artifact.mine ? (
					<Menu.Root>
						<Menu.Trigger
							render={
								<IconButton aria-label="Share or delete">
									<MoreHorizIcon />
								</IconButton>
							}
						/>
						<Menu.Portal>
							<Menu.Positioner align="end">
								<Menu.Popup>
									<Menu.Group>
										<Menu.GroupLabel>Who sees it</Menu.GroupLabel>
										{(["private", "organization", "public"] as const).map((to) => (
											<Menu.Item
												key={to}
												disabled={to === artifact.visibility}
												icon={to === artifact.visibility ? <CheckIcon /> : undefined}
												onClick={() => void object?.show({ id, to }, context).catch(console.error)}
											>
												{AUDIENCE[to]}
											</Menu.Item>
										))}
									</Menu.Group>
									<Menu.Separator />
									<Menu.Item onClick={() => setRemoving(true)}>Delete…</Menu.Item>
								</Menu.Popup>
							</Menu.Positioner>
						</Menu.Portal>
					</Menu.Root>
				) : null}
			</header>
			<Frame key={version} id={id} version={version} title={artifact.title} />
			<Confirm
				title={removing ? `Delete ${artifact.title}?` : undefined}
				text="All its versions go, and its link stops working."
				action="Delete"
				confirmed={() => {
					object?.remove({ id }, context).then(() => go("/", "replace"), console.error);
				}}
				close={() => setRemoving(false)}
			/>
		</div>
	);
}

function standing({ mine, visibility, owner, updatedAt, expiresAt }: ListedArtifact): string {
	const who = mine ? AUDIENCE[visibility] : `By ${owner}`;
	const until = new Date(expiresAt).toLocaleDateString("en", { dateStyle: "medium" });
	return `${who} · updated ${ago(updatedAt)} · deleted on ${until}`;
}

function Frame({ id, version, title }: { id: string; version: number; title: string }) {
	const object = useHold(Artifacts, {});
	const [url, setUrl] = useState<string>();
	useEffect(() => {
		let gone = false;
		object?.open({ id, version }, context).then((to) => {
			if (!gone && to !== null) setUrl(to);
		}, console.error);
		return () => {
			gone = true;
		};
	}, [object, id, version]);
	if (url === undefined) return null;
	return (
		<iframe
			className={styles.frame}
			title={title}
			src={url}
			sandbox="allow-scripts allow-forms allow-modals allow-downloads allow-popups allow-popups-to-escape-sandbox"
		/>
	);
}
