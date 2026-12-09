import { defineConfig } from "vitest/config";

/**
 * The toolkit's own test configuration.
 *
 * The Arrow guard and behaviour suites run under vitest. The template
 * footgun suite runs under `node:test`, because it is written for the
 * plain Node test runner so a host repo can run it with no test
 * framework at all. It is excluded here so vitest does not try to
 * collect it.
 */
export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["**/node_modules/**", "**/dist/**", "test/template-footguns.test.mjs"],
    environment: "happy-dom",
  },
});
