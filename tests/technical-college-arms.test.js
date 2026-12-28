import test from "node:test";
import assert from "node:assert/strict";
import { armForDepartment, armForStudentId, buildArmBackfillPreview, resolveEnrollmentDepartmentArm, technicalClassKey, validateEnrollmentArm } from "../server/technical-college-arms.js";

const enrollment = (studentId, className, arm = null) => ({ student: { studentId, firstName: "Test", lastName: "Student" }, class: { name: className }, session: { name: "2026/2027", isCurrent: true }, status: "ENROLLED", arm });

test("confirmed ranges assign TC1 and TC2 arms and leave TC3 merged", () => {
  assert.equal(armForStudentId("SJSTCM/0073").arm, "A");
  assert.equal(armForStudentId("SJSTCM/0092").arm, "A");
  assert.equal(armForStudentId("SJSTCM/0093").arm, "B");
  assert.equal(armForStudentId("SJSTCM/0113").arm, "B");
  assert.equal(armForStudentId("SJSTCM/0114").arm, "A");
  assert.equal(armForStudentId("SJSTCM/0131").arm, "A");
  assert.equal(armForStudentId("SJSTCM/0132").arm, "B");
  assert.equal(armForStudentId("SJSTCM/0153").arm, "B");
  assert.equal(armForStudentId("SJSTCM/0154").arm, null);
  assert.equal(armForStudentId("SJSTCM/0180").arm, null);
  assert.equal(armForStudentId("SJSTCM/0181"), null);
});

test("arm validation is enrollment class scoped and keeps TC3 merged", () => {
  assert.equal(technicalClassKey("Technical College 1"), "TC1");
  assert.equal(validateEnrollmentArm("TC1", "A"), null);
  assert.equal(validateEnrollmentArm("TC2", "B"), null);
  assert.match(validateEnrollmentArm("TC3", "A"), /merged/);
  assert.match(validateEnrollmentArm("JSS3", "A"), /only be assigned to TC1 or TC2/);
  assert.match(validateEnrollmentArm("TC1", "C"), /Arm A or Arm B/);
  assert.equal(validateEnrollmentArm("TC3", null), null);
});

test("department mapping is exact and rejects missing, invalid, or cross-arm assignments", () => {
  assert.equal(armForDepartment("Carpentry Department"), "A");
  assert.equal(armForDepartment("Computer Department"), "B");
  assert.deepEqual(resolveEnrollmentDepartmentArm(["Building Department", "Fashion Design Department"]), { arm: "A", error: null });
  assert.match(resolveEnrollmentDepartmentArm([]).error, /required/);
  assert.match(resolveEnrollmentDepartmentArm(["Unknown Department"]).error, /not one of the approved/);
  assert.match(resolveEnrollmentDepartmentArm(["Carpentry Department", "Electrical Department"]).error, /both arm groups/);
});

test("read-only backfill preview verifies exact rows, counts, and rerun state", () => {
  const rows = [];
  for (const [start, end, klass] of [[73,92,"TC1"],[93,113,"TC1"],[114,131,"TC2"],[132,153,"TC2"],[154,180,"TC3"]]) {
    for (let id = start; id <= end; id++) rows.push(enrollment(`SJSTCM/${String(id).padStart(4,"0")}`, klass));
  }
  const preview = buildArmBackfillPreview(rows);
  assert.equal(preview.complete, true);
  assert.equal(preview.returnedRows, 108);
  assert.deepEqual(preview.counts, { TC1: { A: 20, B: 21 }, TC2: { A: 18, B: 22 }, TC3: { merged: 27 } });
  assert.equal(preview.rows[0].proposedArm, "A");
  assert.equal(preview.rows.at(-1).proposedArm, null);
  assert.equal(buildArmBackfillPreview(rows).rows.length, 108);
  assert.equal(buildArmBackfillPreview([...rows, rows[0]]).complete, false);
  assert.equal(buildArmBackfillPreview(rows.slice(1)).issues[0].issue, "MISSING_ENROLLMENT");
});

test("backfill preview flags duplicate permanent IDs across student records", () => {
  const preview = buildArmBackfillPreview([
    { ...enrollment("SJSTCM/0073", "TC1", "A"), studentRecordId: "student-one" },
    { ...enrollment("SJSTCM/0073", "TC1", "A"), studentRecordId: "student-two" }
  ]);
  assert.ok(preview.issues.some(issue => issue.studentId === "SJSTCM/0073" && issue.issue === "DUPLICATE_STUDENT_ID"));
  assert.ok(preview.issues.some(issue => issue.studentId === "SJSTCM/0073" && issue.issue === "DUPLICATE_ENROLLMENT"));
});

test("backfill preview distinguishes missing students and inactive student profiles", () => {
  const missing = buildArmBackfillPreview([], { knownStudentIds: [] });
  assert.equal(missing.issues[0].issue, "MISSING_STUDENT");
  const inactive = buildArmBackfillPreview([{ ...enrollment("SJSTCM/0073", "TC1"), studentRecordId: "student-one", studentStatus: "INACTIVE" }], { knownStudentIds: ["SJSTCM/0073"] });
  assert.ok(inactive.issues.some(issue => issue.issue === "INACTIVE_STUDENT"));
});
