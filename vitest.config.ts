import { defineConfig } from "vitest/config";
import { cloudflareTest, readD1Migrations } from "@cloudflare/vitest-plugin";

export default defineConfig(async () => {
  const migrations = await readD1Migrations("./migrations");
  return {
    plugins: [
      cloudflareTest({
        wrangler: { configPath: "./wrangler.toml" },
        miniflare: {
          bindings: {
            TEST_MIGRATIONS: migrations,
            YOUTUBE_API_KEY: "test-key",
            API_TOKEN: "test-token",
            AUTH_ENABLED: "false",
          },
        },
      }),
    ],
    test: {
      setupFiles: ["./test/apply-migrations.ts", "./test/setup-reset.ts"],
      include: ["test/**/*.test.ts"],
    },
  };
});
