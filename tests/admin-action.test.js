import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../public/js/admin-action.js", import.meta.url), "utf8");
function harness() {
  const context = { window: {} };
  vm.runInNewContext(source, context);
  const statuses = [];
  const statusElement = { textContent: "", className: "" };
  return { run: context.window.AdminAction.run, statusElement, statuses };
}

test("a confirmed operation remains successful when the dashboard refresh fails", async () => {
  const h = harness(); let writes = 0;
  const result = await h.run({ actionName: "student creation", operation: async () => { writes++; return { id: "s1" }; }, successMessage: "Student created.", statusElement: h.statusElement, refresh: async () => { throw new Error("refresh offline"); } });
  assert.equal(writes, 1);
  assert.equal(result.state, "succeeded");
  assert.match(h.statusElement.textContent, /Student created.*Dashboard refresh failed/);
  assert.equal(h.statusElement.className, "form-status success");
});

test("definite server errors are shown as failed operations", async () => {
  const h = harness();
  const result = await h.run({ actionName: "assignment", statusElement: h.statusElement, operation: async () => { throw Object.assign(new Error("invalid class"), { outcome: "failed" }); }, successMessage: "Saved." });
  assert.equal(result.state, "failed");
  assert.match(h.statusElement.textContent, /assignment failed.*invalid class/);
});

test("uncertain responses tell the Admin to check before retrying", async () => {
  const h = harness();
  const result = await h.run({ actionName: "student creation", statusElement: h.statusElement, operation: async () => { throw Object.assign(new Error("connection lost"), { outcome: "unknown" }); }, successMessage: "Created." });
  assert.equal(result.state, "unknown");
  assert.match(h.statusElement.textContent, /outcome is uncertain.*check the record before retrying/i);
});

test("concurrent clicks on one control send only one operation", async () => {
  const h = harness(); let writes = 0, release;
  const gate = new Promise(resolve => { release = resolve; });
  const control = { disabled: false };
  const first = h.run({ lockElement: control, actionName: "assignment", operation: async () => { writes++; await gate; }, successMessage: "Saved." });
  const second = await h.run({ lockElement: control, actionName: "assignment", operation: async () => { writes++; }, successMessage: "Saved." });
  assert.equal(second.state, "pending");
  assert.equal(writes, 1);
  assert.equal(control.disabled, true);
  release(); await first;
  assert.equal(control.disabled, false);
});

test("student create retries reuse an actor-scoped idempotency key", async () => {
  const attemptSource = await readFile(new URL("../public/js/student-create-attempt.js", import.meta.url), "utf8");
  const values = new Map();
  const storage = { getItem: key => values.get(key) || null, setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) };
  const context = { window: {} }; vm.runInNewContext(attemptSource, context);
  let sequence = 0;
  const attempt = context.window.StudentCreateAttempt.create({ storage, actorId: "admin-1", createKey: () => `key-${++sequence}` });
  const first = attempt.begin();
  assert.equal(attempt.begin(), first);
  assert.equal(values.size, 1);
  attempt.complete();
  assert.equal(values.size, 0);
  assert.notEqual(attempt.begin(), first);
});

test("student creation sends the idempotency key and server persists a unique tombstone", async () => {
  const [admin, server, schema, migration] = await Promise.all([
    readFile(new URL("../public/js/admin.js", import.meta.url), "utf8"),
    readFile(new URL("../server/index.js", import.meta.url), "utf8"),
    readFile(new URL("../prisma/schema.prisma", import.meta.url), "utf8"),
    readFile(new URL("../prisma/migrations/20261223160000_student_creation_idempotency/migration.sql", import.meta.url), "utf8")
  ]);
  assert.match(admin, /Idempotency-Key": requestKey/);
  assert.match(server, /ON CONFLICT \("actorScope", "keyHash"\) DO NOTHING/);
  assert.match(server, /Idempotent-Replay/);
  assert.match(schema, /model StudentCreateRequest/);
  assert.match(migration, /UNIQUE INDEX "StudentCreateRequest_actorScope_keyHash_key"/);
  assert.match(migration, /INDEX "StudentCreateRequest_studentRecordId_idx"/);
  assert.doesNotMatch(migration, /FOREIGN KEY|REFERENCES/);
});
