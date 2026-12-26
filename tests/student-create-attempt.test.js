import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import vm from "node:vm";

const source = await readFile(new URL("../public/js/student-create-attempt.js", import.meta.url), "utf8");
const createAttempt = vm.runInNewContext(`${source}; window.StudentCreateAttempt.create`, { window: {}, encodeURIComponent });

test("duplicate clicks and network retries reuse one creation key until confirmed success", () => {
  const values = new Map(); let keyNumber = 0;
  const attempt = createAttempt({ storage: { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value), removeItem: key => values.delete(key) }, actorId: "admin-1", createKey: () => `request-${++keyNumber}` });
  const simultaneousClickKey = attempt.begin(), retryKey = attempt.begin();
  assert.equal(simultaneousClickKey, retryKey);
  assert.equal(attempt.begin(), "request-1");
  attempt.complete();
  assert.equal(attempt.begin(), "request-2");
});

test("server serializes normalized same-name admissions and replays an existing key before duplicate warning", async () => {
  const server = await readFile(new URL("../server/index.js", import.meta.url), "utf8");
  const matcher = await readFile(new URL("../server/student-name-matching.js", import.meta.url), "utf8");
  const admin = await readFile(new URL("../public/js/admin.js", import.meta.url), "utf8");
  assert.match(matcher, /pg_advisory_xact_lock\(hashtextextended/);
  assert.match(server, /priorInTransaction/);
  assert.ok(server.indexOf("if (previousRequest.length) return replayStudentRequest(previousRequest[0])") < server.indexOf("const possibleMatches = await lockAndFindStudentNameMatches"), "same-key retries replay before creating another identity or enrolling it");
  assert.match(server, /ON CONFLICT \(\"actorScope\", \"keyHash\"\) DO NOTHING RETURNING \"id\"/);
  assert.match(server, /STUDENT_POSSIBLE_DUPLICATE/);
  assert.match(server, /StudentCreateRequest/);
  assert.match(server, /req\.user\.role !== "ADMIN"/);
  assert.match(server, /duplicateOverrideConfirmed/);
  assert.match(server, /studentNameContainsNullByte\(\{ firstName, middleName, lastName \}\)/);
  assert.match(server, /Names cannot contain null characters\./);
  assert.match(server, /return res\.status\(400\)\.json\(\{ error: "Names cannot contain null characters\." \}\)/);
  assert.ok(server.indexOf("studentNameContainsNullByte({ firstName, middleName, lastName })") < server.indexOf("initialEnrollmentClass = await prisma.class.findUnique"), "invalid name bytes are rejected before database reads");
  assert.match(admin, /formData\.set\("duplicateOverrideConfirmed", "true"\)/);
  const hashedPayload = server.match(/JSON\.stringify\(\{([\s\S]*?)\}\), "utf8"\)\.digest\("hex"\)/)?.[1] || "";
  assert.doesNotMatch(hashedPayload,/duplicateReason/);
});
