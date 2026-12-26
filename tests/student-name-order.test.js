import test from "node:test";
import assert from "node:assert/strict";
import { sortStudentsByName } from "../server/student-name-order.js";

test("student ordering is surname, first name, then middle name and never Student ID", () => {
  const students = [
    { studentId: "A-0001", firstName: "Ada", middleName: "Zara", lastName: "Same" },
    { studentId: "Z-9999", firstName: "Zed", middleName: "A", lastName: "Able" },
    { studentId: "A-9999", firstName: "Ada", middleName: "Anna", lastName: "Same" },
    { studentId: "A-0000", firstName: "Ada", middleName: "Anna", lastName: "Same" }
  ];
  assert.deepEqual(sortStudentsByName(students).map(row => row.studentId), ["Z-9999", "A-9999", "A-0000", "A-0001"]);
});
