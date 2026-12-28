import test from "node:test";
import assert from "node:assert/strict";
import { studentEnrollmentFilters } from "../server/student-list-organization.js";

test("student arm filtering stays enrollment scoped and independent of department", () => {
  assert.deepEqual(studentEnrollmentFilters({ classId: "tc-1", sessionId: "session-27", arm: "a", departmentId: "dept-carpentry" }), {
    classId: "tc-1", sessionId: "session-27", arm: "A", departmentAssignments: { some: { term: "FIRST", departmentId: "dept-carpentry" } }
  });
  assert.deepEqual(studentEnrollmentFilters({ classId: "tc3", arm: "A" }), { classId: "tc3", arm: "A" });
  assert.deepEqual(studentEnrollmentFilters({ arm: "invalid" }), {});
});
