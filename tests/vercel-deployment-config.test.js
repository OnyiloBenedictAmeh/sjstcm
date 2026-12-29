import test from "node:test";
import assert from "node:assert/strict";
import { access, readFile } from "node:fs/promises";
import { createRequire } from "node:module";

test("Vercel Express function includes the complete Vercel Blob distribution", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  assert.ok(config.functions?.["server/index.js"]);
  const includePatterns = Object.values(config.functions).map(fn => fn.includeFiles).flat();

  assert.ok(includePatterns.some(pattern => pattern === "node_modules/@vercel/blob/dist/**"));
  await access(new URL("../node_modules/@vercel/blob/dist/chunk-VIBDXTF6.js", import.meta.url));
  const require = createRequire(import.meta.url);
  assert.match(require.resolve("@vercel/blob"), /@vercel[\\/]blob[\\/]dist[\\/]index\.cjs$/);
  const blob = require("@vercel/blob");
  assert.ok(["del", "get", "put"].every(name => typeof blob[name] === "function"));
});
