import test from "node:test";
import assert from "node:assert/strict";
import { assignNextStudentId } from "../server/student-id.js";

test("assigner continues after mixed-case legacy Student ID formats", async () => {
  const rows = [
    { studentId: "sjstcm/0048" },
    { studentId: "SJSTC/0047" },
    { studentId: "LEGACY-200" }
  ];
  let locked = false;
  const tx = {
    $executeRaw: async strings => { assert.match(strings[0], /LOCK TABLE "Student"/); locked = true; },
    student: { findMany: async () => { assert.equal(locked, true); return rows; } }
  };
  assert.equal(await assignNextStudentId(tx), "SJSTCM/0049");
});

test("assigner skips an exact generated ID already present and grows past four digits", async () => {
  const tx = {
    $executeRaw: async () => {},
    student: { findMany: async () => [{ studentId: "SJSTCM/9999" }, { studentId: "SJSTCM/10000" }] }
  };
  assert.equal(await assignNextStudentId(tx), "SJSTCM/10001");
});
