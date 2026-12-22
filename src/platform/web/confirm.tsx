import { Button, Modal } from "@earendil-works/elanor-react";

export type ConfirmProps = {
	/** What it asks (`undefined`: nothing, closed). */
	readonly title: string | undefined;
	readonly text: string;
	readonly action: string;
	readonly confirmed: () => void;
	readonly close: () => void;
};

/** Asks before something that can't be undone. */
export function Confirm({ title, text, action, confirmed, close }: ConfirmProps) {
	return (
		<Modal.Root open={title !== undefined} onOpenChange={(open) => (open ? undefined : close())}>
			<Modal.Portal>
				<Modal.Backdrop />
				<Modal.Viewport>
					<Modal.Popup>
						<Modal.Title>{title}</Modal.Title>
						<Modal.Description>{text}</Modal.Description>
						<Modal.Actions>
							<Modal.Close render={<Button semantic="negative" />} onClick={confirmed}>
								{action}
							</Modal.Close>
							<Modal.Close render={<Button hierarchy="secondary" />}>Cancel</Modal.Close>
						</Modal.Actions>
					</Modal.Popup>
				</Modal.Viewport>
			</Modal.Portal>
		</Modal.Root>
	);
}
