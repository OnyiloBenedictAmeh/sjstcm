import test from "node:test";
import assert from "node:assert/strict";
import { OFFICIAL_CLASSES, SCHOOL_DEPARTMENTS, classType, isSchoolDepartment } from "../server/school-departments.js";

test("official classes distinguish JSS and TC while retaining legacy class compatibility", () => {
  assert.deepEqual(OFFICIAL_CLASSES.map(item => item.code), ["JSS1", "JSS2", "JSS3", "TC1", "TC2", "TC3"]);
  assert.deepEqual(OFFICIAL_CLASSES.map(item => item.type), ["GENERAL", "GENERAL", "GENERAL", "TECHNICAL", "TECHNICAL", "TECHNICAL"]);
  assert.equal(classType("JSS 2"), "GENERAL");
  assert.equal(classType("TC3"), "TECHNICAL");
  assert.equal(classType("SS 2"), "LEGACY");
});

test("the approved technical department list includes Plumbing and Carpentry only as named entries", () => {
  assert.deepEqual(SCHOOL_DEPARTMENTS, ["Building Department", "Computer Department", "Electrical Department", "Fashion Design Department", "Motor Department", "Plumbing Department", "Carpentry Department", "Welding Department"]);
  for (const department of SCHOOL_DEPARTMENTS) assert.equal(isSchoolDepartment(department), true);
  assert.equal(isSchoolDepartment("Agriculture Department"), false);
});
