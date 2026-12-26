import test from "node:test";
import assert from "node:assert/strict";
import { departmentAssignmentError, isTechnicalClass, saveEnrollmentDepartment } from "../server/student-department-assignments.js";

test("technical department requirement is term-specific and keeps only TC1 First Term pending", () => {
  assert.equal(isTechnicalClass("TC 1"), true);
  assert.equal(isTechnicalClass("TC2"), true);
  assert.equal(isTechnicalClass("TC3"), true);
  assert.equal(departmentAssignmentError({ className: "TC1", term: "FIRST", departmentId: "" }), null);
  assert.match(departmentAssignmentError({ className: "TC1", term: "SECOND", departmentId: "" }), /Choose a department/);
  assert.match(departmentAssignmentError({ className: "TC2", term: "FIRST", departmentId: "" }), /Choose a department/);
  assert.match(departmentAssignmentError({ className: "TC3", term: "THIRD", departmentId: "" }), /Choose a department/);
  assert.match(departmentAssignmentError({ className: "JSS3", term: "FIRST", departmentId: "dept" }), /only be assigned to TC/);
});

test("department updates preserve term scope and record before-and-after audit", async () => {
  const assignments = [], audits = [];
  const tx = {
    studentDepartmentAssignment: {
      findUnique: async ({ where }) => assignments.find(row => row.enrollmentId === where.enrollmentId_term.enrollmentId && row.term === where.enrollmentId_term.term) || null,
      create: async ({ data }) => { const row = { id: `assignment-${assignments.length + 1}`, ...data }; assignments.push(row); return row; },
      update: async ({ where, data }) => Object.assign(assignments.find(row => row.id === where.id), data)
    },
    studentDepartmentAssignmentAudit: { create: async ({ data }) => { audits.push(data); return data; } }
  };
  await saveEnrollmentDepartment(tx, { enrollmentId: "enrollment-1", term: "SECOND", departmentId: "building", actorUserId: "admin-1" });
  await saveEnrollmentDepartment(tx, { enrollmentId: "enrollment-1", term: "THIRD", departmentId: "computer", actorUserId: "admin-1" });
  await saveEnrollmentDepartment(tx, { enrollmentId: "enrollment-1", term: "SECOND", departmentId: "computer", actorUserId: "admin-2", reason: "Approved department change" });
  assert.deepEqual(assignments.map(row => [row.term, row.departmentId]), [["SECOND", "computer"], ["THIRD", "computer"]]);
  assert.equal(audits.length, 1);
  assert.deepEqual(audits[0], { assignmentId: "assignment-1", previousDepartmentId: "building", newDepartmentId: "computer", actorUserId: "admin-2", reason: "Approved department change" });
});
