import test from "node:test";
import assert from "node:assert/strict";
import { departmentAssignmentError, isTechnicalClass, saveEnrollmentDepartment, validateDepartmentChoice } from "../server/student-department-assignments.js";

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

test("TC1 First Term accepts a pending department without writing an assignment; all other TC terms require one", async () => {
  const calls = [];
  const prisma = { department: { findUnique: async args => { calls.push(args); return { id: args.where.id, name: "Building Department" }; } } };
  assert.deepEqual(await validateDepartmentChoice(prisma, { className: "TC1", term: "FIRST", departmentId: "" }), { department: null });
  assert.equal(calls.length, 0);
  assert.match((await validateDepartmentChoice(prisma, { className: "TC1", term: "SECOND", departmentId: "" })).error, /Choose a department/);
  assert.match((await validateDepartmentChoice(prisma, { className: "TC1", term: "THIRD", departmentId: "" })).error, /Choose a department/);
  for (const className of ["TC2", "TC3"]) for (const term of ["FIRST", "SECOND", "THIRD"]) {
    assert.match((await validateDepartmentChoice(prisma, { className, term, departmentId: "" })).error, /Choose a department/);
  }
  const tx = { studentDepartmentAssignment: { findUnique: async () => { throw new Error("pending must not write"); } } };
  assert.equal(await saveEnrollmentDepartment(tx, { enrollmentId: "enrollment-1", term: "FIRST", departmentId: "", actorUserId: "admin-1" }), null);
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
