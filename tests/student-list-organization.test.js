import test from "node:test";
import assert from "node:assert/strict";
import { sortStudentsByDepartment, studentEnrollmentFilters } from "../server/student-list-organization.js";

test("student filters bind class, session, status and FIRST-term department to the same enrollment", () => {
  assert.deepEqual(studentEnrollmentFilters({ classId: "tc2", sessionId: "year-2", departmentId: "building", enrollmentStatus: "ENROLLED" }), {
    classId: "tc2", sessionId: "year-2", status: "ENROLLED", departmentAssignments: { some: { term: "FIRST", departmentId: "building" } }
  });
  assert.deepEqual(studentEnrollmentFilters({ classId: "tc1", sessionId: "year-2", departmentId: "pending" }), {
    classId: "tc1", sessionId: "year-2", class: { name: { in: ["TC1", "TC 1"] } }, departmentAssignments: { none: { term: "FIRST" } }
  });
});

test("department sorting groups by FIRST-term department, then technical class and student name", () => {
  const students = [
    { studentId: "3", firstName: "Zed", lastName: "Smith", enrollments: [{ class: { name: "TC2" }, departmentAssignments: [{ department: { name: "Building Department" } }] }] },
    { studentId: "2", firstName: "Ada", lastName: "Smith", enrollments: [{ class: { name: "TC1" }, departmentAssignments: [{ department: { name: "Building Department" } }] }] },
    { studentId: "4", firstName: "Bob", lastName: "Jones", enrollments: [{ class: { name: "TC1" }, departmentAssignments: [] }] },
    { studentId: "5", firstName: "Mia", lastName: "Ayo", enrollments: [{ class: { name: "JSS3" }, departmentAssignments: [] }] },
    { studentId: "1", firstName: "Bola", lastName: "Smith", enrollments: [{ class: { name: "TC1" }, departmentAssignments: [{ department: { name: "Building Department" } }] }] }
  ];
  assert.deepEqual(sortStudentsByDepartment(students).map(student => student.studentId), ["2", "1", "3", "4", "5"]);
  assert.deepEqual(students.map(student => student.studentId), ["3", "2", "4", "5", "1"], "sorting does not mutate caller records");
});
