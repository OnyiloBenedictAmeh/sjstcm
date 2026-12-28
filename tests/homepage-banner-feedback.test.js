import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";
import { requestFailure } from "../public/js/request-failure.js";

test("banner request feedback distinguishes validation, permission and server outcomes", () => {
  const validation = requestFailure({ method: "POST", status: 400, data: { error: "Heading is required." } });
  assert.equal(validation.outcome, "failed");
  assert.equal(validation.message, "Heading is required.");
  const permission = requestFailure({ method: "PATCH", status: 403, data: { error: "Forbidden" } });
  assert.equal(permission.outcome, "failed");
  const server = requestFailure({ method: "PUT", status: 500, data: { error: "Unable to complete homepage banner request." } });
  assert.equal(server.outcome, "unknown");
  assert.match(server.message, /HTTP 500.*request failed.*saved state is unconfirmed/i);
  assert.doesNotMatch(server.message, /server may have completed/i);
});

test("network interruption, timeout and unreadable success are explicitly unconfirmed", () => {
  const interrupted = requestFailure({ method: "POST", cause: new TypeError("Failed to fetch") });
  assert.equal(interrupted.outcome, "unknown");
  assert.match(interrupted.message, /connection was interrupted.*unconfirmed/i);
  const timeout = requestFailure({ method: "PUT", cause: Object.assign(new Error("Request timed out"), { name: "TimeoutError" }) });
  assert.match(timeout.message, /request timed out.*unconfirmed/i);
  const unreadable = requestFailure({ method: "PATCH", status: 200, unreadableSuccess: true });
  assert.equal(unreadable.outcome, "unknown");
  assert.match(unreadable.message, /returned HTTP 200.*confirm the saved state/i);
});

test("banner create attempt reuses uncertain retry keys and clears only confirmed attempts", async () => {
  const source = await readFile(new URL("../public/js/homepage-banner-attempt.js", import.meta.url), "utf8");
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const context = { window: {} };
  vm.runInNewContext(source, context);
  let sequence = 0;
  const attempt = context.window.HomepageBannerCreateAttempt.create({ storage, actorId: "admin-1", createKey: () => `unique-key-${++sequence}-abcdef` });
  const first = attempt.begin("same banner draft");
  assert.equal(attempt.begin("same banner draft"), first);
  assert.notEqual(attempt.begin("changed draft"), first);
  const current = attempt.pendingKey();
  attempt.complete(first);
  assert.equal(attempt.pendingKey(), current);
  attempt.complete(current);
  assert.equal(attempt.pendingKey(), null);
});

test("Admin banner create sends an idempotency key and reconciles uncertain results from the list", async () => {
  const [admin, routes, html] = await Promise.all([
    readFile(new URL("../public/js/admin.js", import.meta.url), "utf8"),
    readFile(new URL("../server/homepage-banner-routes.js", import.meta.url), "utf8"),
    readFile(new URL("../public/admin/admin.html", import.meta.url), "utf8")
  ]);
  assert.match(admin, /"Idempotency-Key": requestKey/);
  assert.match(admin, /attempt\.pendingKey\(\)/);
  assert.match(admin, /Banner creation was confirmed in the saved banner list/);
  assert.match(routes, /const id = bannerCreateId\(requestKey\)/);
  assert.match(routes, /findUnique\(\{ where: \{ id \} \}\)/);
  assert.match(html, /js\/homepage-banner-attempt\.js/);
  assert.doesNotMatch(admin + routes, /The server may have completed the operation/);
});
