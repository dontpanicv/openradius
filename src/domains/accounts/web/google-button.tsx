import { SocialLogin } from "@earendil-works/elanor-react";
import googleLogo from "./google.svg";

/** Google asks for its own logo on a button like this. */
export function GoogleButton({
	children,
	pending,
	onClick,
}: {
	children: string;
	pending: boolean;
	onClick: () => void;
}) {
	return (
		<SocialLogin icon={<img src={googleLogo} alt="" width={18} height={18} />} disabled={pending} onClick={onClick}>
			{children}
		</SocialLogin>
	);
}
