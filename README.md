# aytm answers

Answer-engine content for the aytm Webflow site, served by Astro.

## Editing an answer

Edit or add a Markdown file in `src/answers/`. Its filename is the URL slug:
`about-aytm.md` is served at `/app/about-aytm` locally, and at
`/<mount-path>/about-aytm` on Webflow Cloud. The answer directory updates
automatically. Keep filenames unchanged when editing existing pages so links
keep working.

```markdown
---
title: Example answer | aytm answers
description: A short description for search engines.
canonical: https://www.aytm.com/answers/example-answer/
---

# Example answer

Write the answer here.
```

`title` and `description` are required. Set `canonical` to the preferred public
URL when one is known; it can differ from the local preview URL. Optional
`robots` sets the robots meta tag. Optional `faq` entries have a `question` and
an `answer`; Astro publishes them as FAQPage JSON-LD. Keep them in sync with
the visible FAQs in the Markdown body. Some migrated pages retain small HTML
elements for existing anchors, link attributes, or expandable FAQs.

Use `listed: false` to omit a page from the directory without making it private.

## Local development

Use Node.js 24 LTS (or Node.js 22.23.4 or newer).

```sh
pnpm install
pnpm dev
pnpm check
pnpm build
pnpm preview
```

Open `http://localhost:4321/app/` for the local directory. Set
`ANSWERS_BASE_PATH` to test a different mount path locally. Webflow Cloud sets
the production mount path from the deployment environment; the app builds its
directory links from Astro's configured base URL. Webflow Cloud uses npm for
its managed deployments.

## Re-running the legacy migrations

Both migrations have already been applied:

- Legacy HTML (`src/answers/<slug>/index.html` and `public/test.html`):

```sh
pnpm migrate:answers <legacy-checkout-path>
```

- Word documents (`2026/**/*.docx` and `2026/MEDIA/*`):

```sh
pnpm migrate:docx [source-dir]
```

Run `migrate:answers` in a copy of the current checkout without the generated
Markdown files (it refuses to overwrite existing Markdown files). `migrate:docx`
converts `.docx` files via Mammoth and Turndown into `src/answers/` and copies
media assets into `src/assets/answers/`. Both leave the source files untouched.
