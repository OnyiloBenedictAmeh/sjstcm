import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";

test("Vercel Express function includes the complete Vercel Blob distribution", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.ok(config.functions?.["**/*.js"]);
  const includePatterns = Object.values(config.functions).map(fn => fn.includeFiles).flat();

  assert.ok(includePatterns.some(pattern => pattern === "node_modules/@vercel/blob/dist/**"));
  const entrypoint = await readFile(new URL("../server.js", import.meta.url), "utf8");
  assert.match(entrypoint, /node_modules\/\@vercel\/blob\/dist\/chunk-VIBDXTF6\.js/);
  await access(new URL("../node_modules/@vercel/blob/dist/chunk-VIBDXTF6.js", import.meta.url));
  await import("@vercel/blob");
});
