import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";

test("production server and Vercel config no longer depend on Vercel Blob", async () => {
  const config = JSON.parse(await readFile(new URL("../vercel.json", import.meta.url), "utf8"));
  const pkg = JSON.parse(await readFile(new URL("../package.json", import.meta.url), "utf8"));
  const lock = JSON.parse(await readFile(new URL("../package-lock.json", import.meta.url), "utf8"));
  assert.equal(pkg.dependencies?.["@vercel/blob"], undefined);
  assert.equal(lock.packages?.["node_modules/@vercel/blob"], undefined);
  assert.equal(config.functions?.["server/index.js"]?.includeFiles, undefined);

  const serverFiles = await readdir(new URL("../server/", import.meta.url));
  for (const filename of serverFiles.filter(name => name.endsWith(".js"))) {
    const source = await readFile(new URL(`../server/${filename}`, import.meta.url), "utf8");
    assert.doesNotMatch(source, /@vercel\/blob/, `${filename} must not import or dynamically load Vercel Blob`);
  }
});

test("Admin image upload controls are disabled with a visible availability message", async () => {
  const source = await readFile(new URL("../public/js/admin.js", import.meta.url), "utf8");
  assert.match(source, /input\.disabled\s*=\s*true/);
  assert.match(source, /Image uploads are temporarily unavailable/);
  assert.match(source, /MutationObserver/);
});
