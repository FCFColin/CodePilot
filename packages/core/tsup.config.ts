import { defineConfig } from "tsup";
import { createBaseConfig } from "../../tsup.base.config";

export default defineConfig(createBaseConfig({
  external: ["bun:test"],
}));
