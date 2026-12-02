import { defineConfig } from "astro/config";

import cloudflare from "@astrojs/cloudflare";
import { satteri } from "@astrojs/markdown-satteri";

export default defineConfig({
  base: process.env.ANSWERS_BASE_PATH ?? "/app",
  output: "server",
  session: false,
  adapter: cloudflare({
    imageService: "passthrough",
  }),
  markdown: {
    processor: satteri({ features: { smartPunctuation: false } }),
  },
});