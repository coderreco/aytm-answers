import { copyFile, mkdir, readdir, writeFile } from "node:fs/promises";
import { basename, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { load } from "cheerio";
import mammoth from "mammoth";
import TurndownService from "turndown";
import { gfm } from "turndown-plugin-gfm";
import { stringify } from "yaml";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const sourceDir = resolve(process.argv[2] ?? join(projectRoot, "2026"));
const destination = join(projectRoot, "src", "answers");
const assetsDest = join(projectRoot, "src", "assets", "answers");

const markdown = new TurndownService({ headingStyle: "atx", bulletListMarker: "-" });
markdown.use(gfm);

function cleanSentinel(text) {
  return text.replace(/[\uec02\uec03]/g, "").trim();
}

function slugify(text) {
  return text
    .toLowerCase()
    .replace(/['’]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function extractBalancedJson(source, startIndex) {
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let i = startIndex; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === "\\") {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === "{") {
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0) return source.slice(startIndex, i + 1);
    }
  }
  return null;
}

function extractFaqFromText(fullText) {
  const candidates = [];

  for (const match of fullText.matchAll(/<script[^>]*application\/ld\+json[^>]*>([\s\S]*?)<\/script>/gi)) {
    candidates.push(match[1].trim());
  }

  if (!candidates.length) {
    const normalized = fullText.replace(/"\{mainEntity"/g, '"mainEntity"');
    let idx = 0;
    while ((idx = normalized.indexOf('"@type"', idx)) !== -1) {
      let open = normalized.lastIndexOf("{", idx);
      let candidateText = normalized;
      if (open === -1 || normalized.slice(open, idx).includes("}")) {
        const ctxIdx = normalized.lastIndexOf('"@context"', idx);
        if (ctxIdx !== -1) {
          candidateText = `${normalized.slice(0, ctxIdx)}{\n${normalized.slice(ctxIdx)}`;
          open = ctxIdx;
        }
      }
      if (open !== -1) {
        const raw = extractBalancedJson(candidateText, open);
        if (raw && raw.includes('"FAQPage"')) {
          candidates.push(raw);
          idx = idx + raw.length;
          continue;
        }
      }
      idx += 7;
    }
  }

  for (const raw of candidates) {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      continue;
    }
    const nodes = Array.isArray(parsed["@graph"]) ? parsed["@graph"] : [parsed];
    for (const node of nodes) {
      if (node?.["@type"] === "FAQPage" && Array.isArray(node.mainEntity)) {
        const faq = node.mainEntity
          .filter((item) => item?.["@type"] === "Question" && item.acceptedAnswer?.["@type"] === "Answer")
          .map((item) => ({
            question: String(item.name).trim(),
            answer: String(item.acceptedAnswer.text).trim(),
          }))
          .filter((item) => item.question && item.answer);
        if (faq.length) return faq;
      }
    }
  }
  return undefined;
}

function extractMetaField(blocks, label) {
  const inlineRe = new RegExp(`^${label}\\s*(?:\\([^)]*\\))?\\s*:\\s*(.+)$`, "i");
  const headerRe = new RegExp(`^${label}(?:\\s*\\([^)]*\\))?$`, "i");
  for (let i = 0; i < blocks.length; i++) {
    const text = blocks[i].text;
    const inline = text.match(inlineRe);
    if (inline) return inline[1].trim();
    if (headerRe.test(text)) {
      for (let j = i + 1; j < blocks.length; j++) {
        if (blocks[j].text) return blocks[j].text;
      }
    }
  }
  return undefined;
}

function reassembleRawHtmlTables($) {
  const children = $("body").children().toArray();
  let i = 0;
  while (i < children.length) {
    const text = cleanSentinel($(children[i]).text());
    const startsDivTable = /^<div\b[^>]*>$/i.test(text)
      && i + 1 < children.length
      && /^<table\b/i.test(cleanSentinel($(children[i + 1]).text()));
    const startsTable = /^<table\b/i.test(text);

    if (!startsDivTable && !startsTable) {
      i++;
      continue;
    }

    const closeTag = startsDivTable ? "</div>" : "</table>";
    const lines = [];
    let j = i;
    let foundEnd = false;
    while (j < children.length) {
      const line = cleanSentinel($(children[j]).text());
      lines.push(line);
      if (line.toLowerCase().includes(closeTag)) {
        foundEnd = true;
        break;
      }
      j++;
    }

    if (foundEnd) {
      const fragment = load(lines.join("\n"), null, false);
      const table = fragment("table").first();
      if (table.length) {
        const caption = table.find("caption").text().trim();
        table.find("caption").remove();
        table.find("tbody th").each((_, th) => {
          const $th = fragment(th);
          $th.replaceWith(`<td><strong>${$th.html()}</strong></td>`);
        });
        const replacement = caption
          ? `<p><em>${caption}</em></p>\n${fragment.html(table)}`
          : fragment.html(table);
        // Drop an immediately preceding duplicate Word table (author kept both Word table and Webflow HTML embed)
        let prev = $(children[i]).prev();
        while (prev.length && prev[0].tagName !== "table" && !cleanSentinel(prev.text())) {
          prev = prev.prev();
        }
        if (prev.length && prev[0].tagName === "table") {
          const prevCols = prev.find("tr").first().find("th, td").length;
          const nextCols = table.find("tr").first().find("th, td").length;
          if (prevCols === nextCols) prev.remove();
        }
        $(children[i]).replaceWith(replacement);
        for (let k = i + 1; k <= j; k++) {
          $(children[k]).remove();
        }
      }
      i = j + 1;
    } else {
      i++;
    }
  }
}

function normalizeTables($) {
  $("table").each((_, table) => {
    const $table = $(table);
    const rows = $table.find("tr").toArray();
    if (rows.length) {
      const firstRow = $(rows[0]);
      firstRow.find("td").each((__, td) => {
        const $td = $(td);
        $td.replaceWith(`<th>${$td.html()}</th>`);
      });
      const thead = $("<thead></thead>").append(firstRow);
      const tbody = $("<tbody></tbody>");
      for (const row of rows.slice(1)) {
        const $row = $(row);
        $row.find("th").each((__, th) => {
          const $th = $(th);
          $th.replaceWith(`<td>${$th.html()}</td>`);
        });
        tbody.append($row);
      }
      $table.empty().append(thead).append(tbody);
    }
    $table.find("th, td").each((__, cell) => {
      const $cell = $(cell);
      // Flatten inner <p> tags inside cells so GFM pipe tables stay single-line
      const parts = $cell.children("p").toArray().map((p) => $(p).html()?.trim()).filter(Boolean);
      if (parts.length) {
        $cell.html(parts.join(" "));
      }
    });
  });
}

function injectDocumentedImages(slug, bodyMd, fullBlocks) {
  if (slug !== "best-market-research-survey-platforms") return bodyMd;

  const findAfter = (prefix) => {
    const line = fullBlocks.find((b) => b.text.startsWith(prefix));
    return line ? line.text.slice(prefix.length).trim() : "";
  };

  const altLines = fullBlocks.filter((b) => b.text.startsWith("Alt text:")).map((b) => b.text.slice("Alt text:".length).trim());
  const capLines = fullBlocks.filter((b) => b.text.startsWith("Caption:")).map((b) => b.text.slice("Caption:".length).trim());

  const img1Alt = altLines[0] || "The Data Quality Report on the Quality tab of an aytm panel study.";
  const img1Cap = capLines[0] || "";
  const img2Alt = altLines[1] || "Table from the aytm Data Quality Benchmark Report comparing Q1 and Q2 2026.";
  const img2Cap = capLines[1] || "";

  let updated = bodyMd;
  const marker1 = "removed by hand.";
  if (updated.includes(marker1)) {
    const block1 = `\n\n![${img1Alt}](../assets/answers/quality-tab-screenshot.png)${img1Cap ? `\n\n*${img1Cap}*` : ""}`;
    updated = updated.replace(marker1, `${marker1}${block1}`);
  }

  const marker2 = "## 6 data quality metrics to ask every survey platform for";
  const idx2 = updated.indexOf(marker2);
  if (idx2 !== -1) {
    const nextHeading = updated.indexOf("\n### ", idx2 + marker2.length);
    if (nextHeading !== -1) {
      const block2 = `\n\n![${img2Alt}](../assets/answers/q1-vs-q2-2026-data-quality-figures.png)${img2Cap ? `\n\n*${img2Cap}*` : ""}\n`;
      updated = updated.slice(0, nextHeading) + block2 + updated.slice(nextHeading);
    }
  }

  void findAfter;
  return updated;
}

async function convertDocx(filePath) {
  const { value: rawHtml } = await mammoth.convertToHtml(
    { path: filePath },
    { convertImage: mammoth.images.imgElement(() => ({ src: "" })) },
  );

  const $ = load(rawHtml);
  // Strip Google Docs bookmark anchors and empty placeholder images
  $("img[src='']").remove();
  $("a").each((_, el) => {
    const $a = $(el);
    if (!$a.attr("href") && !$a.text().trim()) $a.remove();
  });

  // Remove old-draft / review-checklist tail in Content Engine doc
  let children = $("body").children().toArray();
  const checklistIdx = children.findIndex(
    (el) => el.tagName === "h1" && cleanSentinel($(el).text()).startsWith("AEO checklist:"),
  );
  if (checklistIdx !== -1) {
    for (let i = checklistIdx; i < children.length; i++) {
      $(children[i]).remove();
    }
    children = $("body").children().toArray();
  }

  const fullBlocks = children.map((el) => ({
    el,
    tag: el.tagName,
    text: cleanSentinel($(el).text()),
  }));

  const fullText = fullBlocks.map((b) => b.text).join("\n");
  const metaTitle = extractMetaField(fullBlocks, "Meta title");
  const metaDescription = extractMetaField(fullBlocks, "Meta description");
  const explicitSlug = extractMetaField(fullBlocks, "URL slug");
  const canonicalMatch = fullText.match(/<link\s+rel="canonical"\s+href="([^"]+)"/i);
  const canonical = canonicalMatch ? canonicalMatch[1].trim() : undefined;
  const faq = extractFaqFromText(fullText);

  // Locate article start (first real H1, skipping any "AEO article:" brief header)
  let startIdx = fullBlocks.findIndex((b) => b.tag === "h1" && b.text && !/^AEO article:/i.test(b.text));
  if (startIdx === -1) startIdx = 0;
  const h1Text = fullBlocks[startIdx]?.text || "";

  // Locate publish-kit / non-article end after startIdx
  const endIdx = fullBlocks.findIndex((b, idx) => {
    if (idx <= startIdx) return false;
    const t = b.text;
    const nextText = fullBlocks[idx + 1]?.text ?? "";
    return /^Meta title\b/i.test(t)
      || /^Nothing below publishes\b/i.test(t)
      || (/^Appendix$/i.test(t) && /^Nothing below publishes\b/i.test(nextText))
      || /^FAQPage structured data$/i.test(t)
      || /^BlogPosting structured data$/i.test(t);
  });

  for (let i = 0; i < startIdx; i++) {
    $(fullBlocks[i].el).remove();
  }
  if (endIdx !== -1) {
    for (let i = endIdx; i < fullBlocks.length; i++) {
      $(fullBlocks[i].el).remove();
    }
  }

  // Strip sentinel chars from remaining text nodes
  $("body *").contents().each((_, node) => {
    if (node.type === "text" && /[\uec02\uec03]/.test(node.data)) {
      node.data = node.data.replace(/[\uec02\uec03]/g, "");
    }
  });

  reassembleRawHtmlTables($);
  normalizeTables($);

  const slug = explicitSlug || slugify(h1Text);
  const title = metaTitle || h1Text;
  const description = metaDescription;
  if (!slug || !title || !description) {
    throw new Error(`Missing required metadata (slug=${slug}, title=${title}, description=${Boolean(description)})`);
  }

  let bodyMd = markdown.turndown($("body").html() ?? "").trim();
  bodyMd = injectDocumentedImages(slug, bodyMd, fullBlocks);
  if (!bodyMd) throw new Error("Empty Markdown body");

  const frontmatter = {
    title,
    description,
    ...(canonical && { canonical }),
    ...(faq && { faq }),
  };

  return {
    slug,
    target: join(destination, `${slug}.md`),
    content: `---\n${stringify(frontmatter)}---\n\n${bodyMd}\n`,
    faqCount: faq?.length ?? 0,
  };
}

// Copy media assets from 2026/MEDIA into src/assets/answers
const mediaDir = join(sourceDir, "MEDIA");
try {
  const mediaFiles = (await readdir(mediaDir)).filter((f) => /\.(png|jpe?g|webp|svg)$/i.test(f));
  if (mediaFiles.length) {
    await mkdir(assetsDest, { recursive: true });
    for (const file of mediaFiles) {
      await copyFile(join(mediaDir, file), join(assetsDest, basename(file)));
    }
    console.log(`Copied ${mediaFiles.length} media assets to src/assets/answers/.`);
  }
} catch {
  // No MEDIA folder
}

const docxFiles = (await readdir(sourceDir, { recursive: true }))
  .filter((file) => file.toLowerCase().endsWith(".docx") && !basename(file).startsWith("~$"))
  .sort()
  .map((file) => join(sourceDir, file));

if (!docxFiles.length) throw new Error(`No .docx files found in ${sourceDir}`);

const results = [];
for (const file of docxFiles) {
  try {
    results.push(await convertDocx(file));
  } catch (error) {
    throw new Error(`Could not convert ${relative(projectRoot, file)}`, { cause: error });
  }
}

await mkdir(destination, { recursive: true });
for (const { slug, target, content, faqCount } of results) {
  await writeFile(target, content, "utf8");
  console.log(`  ${slug}.md (FAQs: ${faqCount})`);
}
console.log(`Converted ${results.length} Word documents to Markdown.`);
