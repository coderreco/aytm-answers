import { readdir, readFile, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const projectRoot = fileURLToPath(new URL("../", import.meta.url));
const answersDir = resolve(process.argv[2] ?? join(projectRoot, "src", "answers"));

const files = (await readdir(answersDir, { recursive: true }))
  .filter((file) => file.endsWith(".md"))
  .sort();

let updatedCount = 0;

for (const file of files) {
  const filePath = join(answersDir, file);
  const content = await readFile(filePath, "utf8");
  const match = content.match(/^---\r?\n([\s\S]*?)\r?\n---(\r?\n[\s\S]*)$/);
  if (!match) continue;

  const [, frontmatter, rest] = match;
  const lineEnding = content.includes("\r\n") ? "\r\n" : "\n";
  const lines = frontmatter.split(/\r?\n/);
  const filtered = lines.filter((line) => !/^styled\s*:/.test(line));

  if (filtered.length !== lines.length) {
    const next = `---${lineEnding}${filtered.join(lineEnding)}${lineEnding}---${rest}`;
    await writeFile(filePath, next, "utf8");
    updatedCount++;
  }
}

console.log(`Removed styled frontmatter from ${updatedCount} Markdown files (scanned ${files.length}).`);
