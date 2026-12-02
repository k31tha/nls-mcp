import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // tsc emits compiled *.test.js into build/; collecting them runs every test twice
    exclude: [...configDefaults.exclude, "build/**"],
  },
});
