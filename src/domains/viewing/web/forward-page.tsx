import { useHold } from "@earendil-works/chord/react";
import { useEffect, useState } from "react";
import { Centered } from "../../../platform/web/centered.tsx";
import { context } from "../../../platform/web/objects.ts";
import { go } from "../../../platform/web/routes.ts";
import { Viewing } from "../contract.ts";

/** Someone opened a tunnel address without a view of it: goes on to the Pi's page here, or into the forward. */
export function ForwardPage({ addressOf }: { addressOf: (server: string) => string }) {
	const viewing = useHold(Viewing, {});
	const [refused, setRefused] = useState(false);
	useEffect(() => {
		const query = new URLSearchParams(location.search);
		const path = query.get("path") ?? "/";
		viewing?.find({ host: query.get("host") ?? "", path }, context).then(
			(found) => {
				if (found === null) setRefused(true);
				else if (found.kind === "forward") location.replace(found.url);
				else go(addressOf(found.server) + (/^\/(?!\/|_)/.test(path) ? path : ""), "replace");
			},
			() => setRefused(true),
		);
	}, [viewing, addressOf]);
	return refused ? (
		<Centered title="You can't open this page" text="It isn't there any more, or it isn't shared with you." />
	) : null;
}
