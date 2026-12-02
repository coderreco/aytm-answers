import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { dirname, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "cheerio";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { stringify } from "yaml";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const sourceRoot = resolve(process.argv[2] ?? projectRoot);
const sourceAnswers = join(sourceRoot, "src", "answers");
const destination = join(projectRoot, "src", "answers");
const markdown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" });

markdown.use(gfm);
markdown.addRule("semanticSections", {
  filter: ["article", "details", "footer", "header", "main", "section"],
  replacement(content, node) {
    const openingTag = node.outerHTML.slice(0, node.outerHTML.indexOf(">") + 1);
    return `\n\n${openingTag}\n\n${content.trim()}\n\n</${node.nodeName.toLowerCase()}>\n\n`;
  },
});
markdown.addRule("preserveAttributes", {
  filter(node) {
    if (node.nodeName === "A") {
      return Array.from(node.attributes).some(({ name }) => name !== "href" && name !== "title");
    }
    return node.nodeName === "SUMMARY" || (["H2", "P", "UL"].includes(node.nodeName) && node.hasAttributes());
  },
  replacement: (_content, node) => node.isBlock
    ? `\n\n${node.outerHTML}\n\n`
    : node.outerHTML,
});

function convert(html, listed) {
  const $ = load(html);
  const title = $("title").text().trim();
  const description = $('meta[name="description"]').attr("content")?.trim();
  if (!title || !description) throw new Error("Missing title or description");

  const canonical = $('link[rel="canonical"]').attr("href");
  const robots = $('meta[name="robots"]').attr("content");
  const scripts = $("script");
  if (scripts.length > 1 || (scripts.length && scripts.attr("type") !== "application/ld+json")) {
    throw new Error("Unexpected script markup");
  }
  let faq;
  if (scripts.length) {
    const data = JSON.parse(scripts.text());
    if (data["@context"] !== "https://schema.org" || data["@type"] !== "FAQPage") {
      throw new Error("Expected FAQPage structured data");
    }
    faq = data.mainEntity.map((item) => {
      if (item["@type"] !== "Question" || item.acceptedAnswer?.["@type"] !== "Answer"
        || typeof item.name !== "string" || typeof item.acceptedAnswer.text !== "string") {
        throw new Error("Invalid FAQ question or answer");
      }
      return { question: item.name, answer: item.acceptedAnswer.text };
    });
  }

  scripts.remove();
  $("style").remove();
  const body = markdown.turndown($("body").html() ?? "");
  if (!body) throw new Error("Missing answer body");

  const frontmatter = {
    title,
    description,
    ...(canonical && { canonical }),
    ...(robots && { robots }),
    ...(!listed && { listed }),
    ...(faq && { faq }),
  };
  return `---\n${stringify(frontmatter)}---\n\n${body}\n`;
}

const files = (await readdir(sourceAnswers, { recursive: true }))
  .filter((file) => file.endsWith(`${sep}index.html`))
  .sort();
if (!files.length) throw new Error(`No answer HTML files found in ${sourceAnswers}`);

const sources = files.map((file) => ({
  source: join(sourceAnswers, file),
  target: join(destination, `${dirname(file)}.md`),
  listed: true,
}));
sources.push({
  source: join(sourceRoot, "public", "test.html"),
  target: join(destination, "test.md"),
  listed: false,
});

const converted = await Promise.all(sources.map(async ({ source, target, listed }) => {
  try {
    return { target, content: convert(await readFile(source, "utf8"), listed) };
  } catch (error) {
    throw new Error(`Could not convert ${relative(sourceRoot, source)}`, { cause: error });
  }
}));

for (const { target, content } of converted) {
  await mkdir(dirname(target), { recursive: true });
  await writeFile(target, content, { flag: "wx" });
}
console.log(`Converted ${converted.length} HTML files to Markdown.`);
