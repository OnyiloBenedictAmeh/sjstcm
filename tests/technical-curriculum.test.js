import test from "node:test";
import assert from "node:assert/strict";
import { TC1_FIRST_TERM_CATALOGUE_ALIASES, TC1_FIRST_TERM_SUBJECTS, isTc1Class, mapExactSubjects } from "../server/technical-curriculum.js";

test("TC1 First Term compulsory curriculum preserves all 23 approved display names", () => {
  assert.equal(TC1_FIRST_TERM_SUBJECTS.length, 23);
  assert.equal(new Set(TC1_FIRST_TERM_SUBJECTS).size, 23);
  assert.deepEqual(TC1_FIRST_TERM_SUBJECTS.slice(8, 13), ["RME", "Technical Drawing", "General Metal Work (GMW)", "Building Drawing", "Introduction to Building (IBC)"]);
  assert.ok(TC1_FIRST_TERM_SUBJECTS.includes("Fashion & Design"));
});

test("TC1 curriculum resolves only the approved catalogue names and aliases", () => {
  const result = mapExactSubjects([{ id: "1", name: "English Language" }, { id: "2", name: "Religious and Moral Education" }], ["English Language", "RME"]);
  assert.equal(result.mapped.length, 1);
  assert.deepEqual(result.missing, ["RME"]);
  assert.deepEqual(result.ambiguous, []);
  assert.deepEqual(TC1_FIRST_TERM_CATALOGUE_ALIASES, {
    "Bricks (BBC)": "BRICKS/ BLOCKS LAYING AND CONCRETING (BBC)",
    "Electrical Installation": "ELECTRICAL INSTALLATION AND MAINTENANCE WORKS",
    "Fashion & Design": "GARMENT MAKING"
  });
  const aliasCatalogue = Object.entries(TC1_FIRST_TERM_CATALOGUE_ALIASES).map(([requiredName, name], index) => ({ id: `alias-${index}`, name, isActive: true, requiredName }));
  const aliasResult = mapExactSubjects(aliasCatalogue, Object.keys(TC1_FIRST_TERM_CATALOGUE_ALIASES));
  assert.equal(aliasResult.mapped.length, 3);
  assert.equal(aliasResult.missing.length, 0);
  assert.deepEqual(aliasResult.mapped.map(row => row.subject.name), Object.values(TC1_FIRST_TERM_CATALOGUE_ALIASES));
});

test("TC1 curriculum reports missing, ambiguous and inactive catalogue entries", () => {
  const result = mapExactSubjects([
    { id: "one", name: "English Language", isActive: true },
    { id: "two", name: "Mathematics", isActive: true },
    { id: "three", name: "MATHEMATICS", isActive: true },
    { id: "inactive", name: "Civic Education", isActive: false }
  ], ["English Language", "Mathematics", "Civic Education"]);
  assert.deepEqual(result.missing, ["Civic Education"]);
  assert.deepEqual(result.ambiguous, [{ requiredName: "Mathematics", catalogueName: "Mathematics", subjectIds: ["two", "three"] }]);
});

test("the curriculum preset is limited to TC1 class labels", () => {
  assert.equal(isTc1Class("TC1"), true);
  assert.equal(isTc1Class(" TC 1 "), true);
  assert.equal(isTc1Class("TC2"), false);
  assert.equal(isTc1Class("JSS 1"), false);
});
