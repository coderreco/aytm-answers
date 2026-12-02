import { defineCollection } from "astro:content";
import { glob } from "astro/loaders";
import { z } from "astro/zod";

const answers = defineCollection({
  loader: glob({
    base: "./src/answers",
    pattern: "**/*.md",
    generateId: ({ entry }) => entry.replace(/\.md$/, ""),
  }),
  schema: z.object({
    title: z.string().min(1),
    description: z.string().min(1),
    canonical: z.url().optional(),
    robots: z.string().optional(),
    listed: z.boolean().default(true),
    faq: z.array(z.object({
      question: z.string().min(1),
      answer: z.string().min(1),
    })).optional(),
  }),
});

export const collections = { answers };
