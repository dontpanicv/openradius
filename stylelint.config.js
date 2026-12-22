import { fileURLToPath } from "node:url";
import { createStrictConfig } from "@earendil-works/stylelint-plugin-design-tokens";

const catalogue = fileURLToPath(import.meta.resolve("@earendil-works/design-tokens/pi.catalog.json"));

export default createStrictConfig({ catalogue, foundationFiles: ["src/shell/web/main.css"] });
