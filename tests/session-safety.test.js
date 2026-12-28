import test from "node:test";
import assert from "node:assert/strict";
import { createSingleFlight, sameDraft, sessionCountdown, shouldPreserveScoreEntryOn401, shouldWarnBeforeNavigation } from "../public/js/session-safety.js";

test("session warning starts inside the two-minute window and countdown reaches expiry", () => {
  assert.deepEqual(sessionCountdown(130000, 0), { known: true, expired: false, warning: false, remainingMs: 130000, label: "2:10" });
  assert.equal(sessionCountdown(119000, 0).warning, true);
  assert.equal(sessionCountdown(61000, 0).label, "1:01");
  assert.equal(sessionCountdown(1000, 1000).expired, true);
});

test("unsaved score snapshots trigger navigation warnings and remain recoverable after auth expires", () => {
  const saved = [{ enrollmentId: "enroll-1", ca1Score: 8 }];
  const edited = [{ enrollmentId: "enroll-1", ca1Score: 9 }];
  assert.equal(sameDraft(saved, [...saved]), true);
  assert.equal(shouldWarnBeforeNavigation(saved, edited), true);
  assert.equal(shouldPreserveScoreEntryOn401(true), true);
  assert.equal(shouldPreserveScoreEntryOn401(false), false);
  assert.equal(shouldWarnBeforeNavigation(saved, saved), false);
});

test("single-flight draft saving prevents overlapping duplicate requests and releases after failure", async () => {
  const run = createSingleFlight();
  let calls = 0, release;
  const pending = run(() => { calls++; return new Promise(resolve => { release = resolve; }); });
  const duplicate = run(() => { calls++; return "duplicate"; });
  assert.equal(calls, 0, "tasks start in the next microtask");
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(pending, duplicate);
  release("saved");
  assert.equal(await pending, "saved");
  assert.equal(await run(async () => { calls++; throw new Error("offline"); }).catch(error => error.message), "offline");
  assert.equal(await run(async () => { calls++; return "retry"; }), "retry");
  assert.equal(calls, 3);
});
