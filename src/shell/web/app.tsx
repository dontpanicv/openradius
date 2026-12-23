import { Mark } from "../../platform/web/logo.tsx";
// The web app: which page an address is, and what each is made of.

import { useHold, useWatch } from "@earendil-works/chord/react";
import { Button, Container, Page, PageHeader, Text } from "@earendil-works/elanor-react";
import { useCallback, useEffect, useMemo } from "react";
import { Account } from "../../domains/accounts/contract.ts";
import { AddDeviceSection, PasskeysSection, PeopleSection, signOut } from "../../domains/accounts/web.ts";
import { ArtifactPage, ArtifactsSection } from "../../domains/artifacts/web.ts";
import { BackupsSection } from "../../domains/backups/web.ts";
import { AddMachine, AuthorizePage, DevicePage, OtherConnectionsSection } from "../../domains/connecting/web.ts";
import type { ListedServer } from "../../domains/directory/contract.ts";
import { ServersSections, useServers } from "../../domains/directory/web.ts";
import { ForwardPage, PiPage } from "../../domains/viewing/web.ts";
import { Centered } from "../../platform/web/centered.tsx";
import { useAction } from "../../platform/web/objects.ts";
import { go, linkTo, usePath } from "../../platform/web/routes.ts";
import styles from "./app.module.css";

const ARTIFACT_PATH = /^\/artifact\/([0-9a-f]{24})$/;

const PI_PATH = /^\/pi\/([^/]+)\/([0-9a-f-]{36})(?:\/|$)/;

export function App() {
	const path = usePath();
	const servers = useServers();
	const organization = useWatch(useHold(Account, {})?.organization)?.id;
	const addressOf = useCallback((server: string) => `/pi/${organization}/${server}`, [organization]);
	const addressOfListed = useCallback((server: ListedServer) => addressOf(server.id), [addressOf]);
	const [, inOrganization, server] = PI_PATH.exec(path) ?? [];
	const elsewhere = organization !== undefined && inOrganization !== undefined && inOrganization !== organization;
	// The Pi's page makes links from its address, so a wrong one is put right.
	useEffect(() => {
		if (elsewhere && server !== undefined) go(addressOf(server), "replace");
	}, [elsewhere, server, addressOf]);
	const artifact = ARTIFACT_PATH.exec(path)?.[1];

	if (path === "/device") return <DevicePage />;
	if (path === "/authorize") return <AuthorizePage />;
	if (organization === undefined || elsewhere) return null;
	if (server !== undefined) {
		return (
			<PiPage key={server} base={addressOf(server)} server={server} servers={servers} addressOf={addressOfListed} />
		);
	}
	if (artifact !== undefined) return <ArtifactPage key={artifact} id={artifact} />;
	switch (path) {
		case "/":
			return <Home servers={servers} addressOf={addressOfListed} />;
		case "/forward":
			return <ForwardPage addressOf={addressOf} />;
		default:
			return (
				<Centered title="There is no such page">
					<Button render={<a {...linkTo("/")} />} nativeButton={false}>
						All Pis
					</Button>
				</Centered>
			);
	}
}

function Home(props: { servers: readonly ListedServer[] | undefined; addressOf: (server: ListedServer) => string }) {
	const { servers, addressOf } = props;
	const leave = useAction(signOut);
	const listed = useMemo(() => new Set((servers ?? []).map(({ connection }) => connection)), [servers]);
	return (
		<Container render={<main />} className={styles.home}>
			<Page>
				<PageHeader.Root>
					<PageHeader.Row>
						<PageHeader.Title level={1}>
							<span className={styles.name}>
								<Mark />
								OpenRadius
							</span>
						</PageHeader.Title>
						<PageHeader.Actions>
							<Button hierarchy="secondary" pending={leave.pending} onClick={() => void leave.run()}>
								Sign out
							</Button>
						</PageHeader.Actions>
					</PageHeader.Row>
					{leave.failed ? <Text role="alert">You are still signed in: that did not work. Try again.</Text> : null}
				</PageHeader.Root>
				<ServersSections addressOf={addressOf} addMachine={<AddMachine />} />
				{servers === undefined ? null : <OtherConnectionsSection listed={listed} />}
				<ArtifactsSection />
				<BackupsSection />
				<PeopleSection />
				<PasskeysSection />
				<AddDeviceSection />
			</Page>
		</Container>
	);
}
