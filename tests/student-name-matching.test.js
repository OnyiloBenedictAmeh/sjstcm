import test from "node:test";
import assert from "node:assert/strict";
import { duplicateOverrideIsRecorded, findExactStudentNameMatches, normalizeStudentName } from "../server/student-name-matching.js";

const profile = (studentId, firstName, middleName, lastName, className) => ({ studentId, firstName, middleName, lastName, enrollments: [{ class: { name: className }, session: { name: "2026/2027" } }] });

test("duplicate matching trims, collapses spaces and ignores case across classes and sessions", () => {
  const existing = [profile("SJSTCM/0071", "ZEGE", "", "RAYMOND", "JSS 3")];
  assert.equal(normalizeStudentName({ firstName: " zege ", middleName: "", lastName: " raymond  " }), normalizeStudentName(existing[0]));
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: " zege ", middleName: "", lastName: " raymond  " }).map(row => row.studentId), ["SJSTCM/0071"]);
});

test("different first or middle names are siblings, not automatic duplicate blocks", () => {
  const existing = [profile("SJ-1", "Ada", "Grace", "Okafor", "JSS 1"), profile("SJ-2", "Ada", "", "Okafor", "JSS 2")];
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: "Ada", middleName: "Grace", lastName: "Okafor" }).map(row => row.studentId), ["SJ-1"]);
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: "Ada", middleName: "Joy", lastName: "Okafor" }), []);
  assert.deepEqual(findExactStudentNameMatches(existing, { firstName: "Ada", middleName: "", lastName: "Okafor" }).map(row => row.studentId), ["SJ-2"]);
});

test("an exact-name match proceeds only with a recorded Admin override reason", () => {
  const matches = [{ studentId: "SJSTCM/0071" }];
  assert.equal(duplicateOverrideIsRecorded(matches, ""), false);
  assert.equal(duplicateOverrideIsRecorded(matches, "Separate student, verified identity"), true);
  assert.equal(duplicateOverrideIsRecorded([], ""), true);
});
