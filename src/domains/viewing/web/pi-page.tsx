import { useHold } from "@earendil-works/chord/react";
import { ExpandMoreIcon, LaptopMacIcon } from "@earendil-works/elanor-icons-react";
import { Button, Menu, Stack } from "@earendil-works/elanor-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { context } from "../../../platform/web/objects.ts";
import { go } from "../../../platform/web/routes.ts";
import type { ListedServer } from "../../directory/contract.ts";
import { Viewing } from "../contract.ts";
import type { Values } from "./bridge.ts";
import { type FrameState, PiFrame } from "./pi-frame.ts";
import styles from "./pi-page.module.css";

export type PiPageProps = {
	/** The Pi's address in this app, without a `/` at its end. */
	readonly base: string;
	readonly server: string;
	/** Every server this person may open (`undefined`: not known yet). */
	readonly servers: readonly ListedServer[] | undefined;
	readonly addressOf: (server: ListedServer) => string;
};

/** Where Pi Roam lays itself out as on a phone. */
const NARROW = "(width < 48rem)";

/** The bar Pi Roam draws, which the switcher lies in. */
const BAR = { narrow: 48, wide: 44 } as const;

/** Where the switcher lies, as the page needs it; Pi's own rail button goes left of it on a phone. */
function valuesOf(switcher: HTMLElement, probe: HTMLElement, base: string): Values {
	const inset = getComputedStyle(probe);
	const [top, right, bottom, left] = [inset.paddingTop, inset.paddingRight, inset.paddingBottom, inset.paddingLeft].map(
		(value) => Number.parseFloat(value) || 0,
	) as [number, number, number, number];
	const box = switcher.getBoundingClientRect();
	const narrow = matchMedia(NARROW).matches;
	const height = narrow ? BAR.narrow : BAR.wide;
	const x = box.right + 8;
	return {
		insets: { top: top + height, right, bottom, left },
		titlebarArea: { x, y: top, width: Math.max(0, innerWidth - right - x), height },
		titlebarAreaInsetRight: right,
		regions: [
			{ id: narrow ? "pi-phone-switcher" : "pi-switcher", x: box.x, y: box.y, width: box.width, height: box.height },
		],
		linkBase: location.origin + base,
	};
}

export function PiPage({ base, server, servers, addressOf }: PiPageProps) {
	const viewing = useHold(Viewing, {});
	const frame = useRef<HTMLIFrameElement>(null);
	const switcher = useRef<HTMLButtonElement>(null);
	const probe = useRef<HTMLDivElement>(null);
	const pi = useRef<PiFrame>(undefined);
	const [state, setState] = useState<FrameState>("opening");
	const listed = servers?.find(({ id }) => id === server);
	const online = listed?.online;

	useEffect(() => {
		if (viewing === undefined || !frame.current || !switcher.current || !probe.current) return;
		const [button, insets] = [switcher.current, probe.current];
		const values = () => valuesOf(button, insets, base);
		const path = (location.pathname.slice(base.length) || "/") + location.search;
		const made = new PiFrame(frame.current, path, values(), {
			open: (at) => viewing.open({ server, path: at }, context),
			moved: (at, title) => {
				history.replaceState(history.state, "", base + at);
				document.title = title || "OpenRadius";
			},
			show: setState,
		});
		pi.current = made;
		void made.load();
		const placed = () => made.place(values());
		const sizes = new ResizeObserver(placed);
		sizes.observe(button);
		addEventListener("resize", placed);
		return () => {
			sizes.disconnect();
			removeEventListener("resize", placed);
			made.stop();
			document.title = "OpenRadius";
		};
	}, [viewing, server, base]);

	// A Pi that comes back is opened again, unless its page is there: that one reconnects by itself.
	const wasOnline = useRef(online);
	useEffect(() => {
		if (online === true && wasOnline.current === false && state !== "shown") void pi.current?.load();
		wasOnline.current = online;
	}, [online, state]);

	return (
		<div className={styles.page} data-state={state}>
			<iframe
				ref={frame}
				className={styles.frame}
				title={listed?.name ?? "Pi"}
				allow="clipboard-read; clipboard-write; microphone; camera; fullscreen; autoplay; screen-wake-lock"
			/>
			{state === "shown" ? null : (
				<div className={styles.cover}>
					<Cover state={state} listed={listed} known={servers !== undefined} retry={() => void pi.current?.load()} />
				</div>
			)}
			<div ref={probe} className={styles.probe} />
			<div className={styles.switcher}>
				<Menu.Root>
					<Menu.Trigger
						ref={switcher}
						render={<Button hierarchy="tertiary" density="compact" iconEnd={<ExpandMoreIcon />} />}
					>
						<span className={styles.name}>{listed?.name ?? "Pi"}</span>
					</Menu.Trigger>
					<Menu.Portal>
						<Menu.Positioner align="start">
							<Menu.Popup>
								<Menu.Group>
									<Menu.GroupLabel>Pis</Menu.GroupLabel>
									{(servers ?? [])
										.filter(({ kind }) => kind === "pi")
										.map((other) => (
											<Menu.Item
												key={other.id}
												icon={<LaptopMacIcon />}
												endAdornment={other.online ? undefined : "Offline"}
												disabled={other.id === server}
												onClick={() => go(addressOf(other))}
											>
												{other.name}
											</Menu.Item>
										))}
								</Menu.Group>
								<Menu.Separator />
								<Menu.Item onClick={() => void pi.current?.load()}>Reload</Menu.Item>
								<Menu.Item onClick={() => go("/")}>All Pis and account</Menu.Item>
							</Menu.Popup>
						</Menu.Positioner>
					</Menu.Portal>
				</Menu.Root>
			</div>
		</div>
	);
}

/** What lies over a page that is not on screen. */
function Cover(props: {
	state: FrameState;
	listed: ListedServer | undefined;
	known: boolean;
	retry: () => void;
}): ReactNode {
	const { state, listed, known, retry } = props;
	const [slow, setSlow] = useState(false);
	useEffect(() => {
		const timer = setTimeout(() => setSlow(true), 12_000);
		return () => clearTimeout(timer);
	}, []);
	const name = listed?.name ?? "This Pi";
	const back = (
		<Button hierarchy="secondary" onClick={() => go("/")}>
			All Pis
		</Button>
	);
	if (state === "refused" || (known && listed === undefined)) {
		return (
			<Centered title="You can't open this Pi" text="It was removed, or it isn't shared with you any more.">
				{back}
			</Centered>
		);
	}
	if (listed?.online === false) {
		return (
			<Centered title={`${name} is offline`} text="It opens here as soon as it is back.">
				{back}
			</Centered>
		);
	}
	if (state === "failed" || slow) {
		return (
			<Centered title={`${name} did not open`}>
				<Stack direction="row" gap="small">
					<Button onClick={retry}>Try again</Button>
					{back}
				</Stack>
			</Centered>
		);
	}
	return null;
}
