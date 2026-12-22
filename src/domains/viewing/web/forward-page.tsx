import { useHold } from "@earendil-works/chord/react";
import { useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { context } from "../../../platform/web/objects.ts";
import { go } from "../../../platform/web/routes.ts";
import { Viewing } from "../contract.ts";

/** Someone opened a Pi's own address without a view of it: goes on to that Pi's page here. */
export function ForwardPage({ addressOf }: { addressOf: (server: string) => string }) {
	const viewing = useHold(Viewing, {});
	const [refused, setRefused] = useState(false);
	useEffect(() => {
		const query = new URLSearchParams(location.search);
		const path = query.get("path") ?? "/";
		viewing?.serverAt({ host: query.get("host") ?? "" }, context).then(
			(server) => {
				if (server === null) setRefused(true);
				else go(addressOf(server) + (/^\/(?!\/|_)/.test(path) ? path : ""), "replace");
			},
			() => setRefused(true),
		);
	}, [viewing, addressOf]);
	return refused ? (
		<Centered title="You can't open this page" text="It isn't there any more, or it isn't shared with you." />
	) : null;
}
