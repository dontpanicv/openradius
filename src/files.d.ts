declare module "*.module.css" {
	const classes: Readonly<Record<string, string>>;
	export default classes;
}

declare module "*.css";

/** An image's address once built. */
declare module "*.svg" {
	const address: string;
	export default address;
}
