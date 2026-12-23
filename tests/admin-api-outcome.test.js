import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../public/js/admin.js", import.meta.url), "utf8");
const start = source.indexOf("async function api(url, options = {}) {");
const end = source.indexOf("\nconst permittedAreaDefinitions", start);
assert.ok(start >= 0 && end > start);
const apiSource = source.slice(start, end) + "\nglobalThis.testApi = api;";
function createApi(fetch) {
  const context = { fetch, window: { location: {} }, FormData: class FormData {}, showLockedDoor() {} };
  vm.runInNewContext(apiSource, context);
  return context.testApi;
}

test("network interruption on a write is reported as uncertain and retains retryable request identity", async () => {
  const api = createApi(async () => { throw new Error("offline"); });
  await assert.rejects(api("/api/admin/students", { method: "POST", headers: { "Idempotency-Key": "same-key" }, body: "{}" }), error => error.outcome === "unknown" && /check records before retrying/i.test(error.message));
});

test("a genuine 4xx write rejection is a definite failure", async () => {
  const api = createApi(async () => ({ status: 409, ok: false, text: async () => JSON.stringify({ error: "conflict" }) }));
  await assert.rejects(api("/api/admin/students", { method: "POST", body: "{}" }), error => error.outcome === "failed" && error.message === "conflict");
});

test("a server error after a write is treated as uncertain", async () => {
  const api = createApi(async () => ({ status: 500, ok: false, text: async () => JSON.stringify({ error: "internal error" }) }));
  await assert.rejects(api("/api/admin/students", { method: "POST", body: "{}" }), error => error.outcome === "unknown" && /may have completed/i.test(error.message));
});

test("a successful write with an unreadable response is not reported as a definite failure", async () => {
  const api = createApi(async () => ({ status: 201, ok: true, text: async () => "not-json" }));
  await assert.rejects(api("/api/admin/students", { method: "POST", body: "{}" }), error => error.outcome === "unknown" && /server returned success/i.test(error.message));
});

test("successful write responses are returned to the action lifecycle", async () => {
  const api = createApi(async () => ({ status: 201, ok: true, text: async () => JSON.stringify({ id: "created" }) }));
  const result = await api("/api/admin/students", { method: "POST", body: "{}" });
  assert.equal(result.id, "created");
});
