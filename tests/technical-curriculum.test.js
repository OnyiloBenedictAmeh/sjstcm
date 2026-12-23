import test from "node:test";
import assert from "node:assert/strict";
import { TC1_FIRST_TERM_SUBJECTS, isTc1Class, mapExactSubjects } from "../server/technical-curriculum.js";

test("TC1 First Term compulsory curriculum preserves all 23 approved display names", () => {
  assert.equal(TC1_FIRST_TERM_SUBJECTS.length, 23);
  assert.equal(new Set(TC1_FIRST_TERM_SUBJECTS).size, 23);
  assert.deepEqual(TC1_FIRST_TERM_SUBJECTS.slice(8, 13), ["RME", "Technical Drawing", "General Metal Work (GMW)", "Building Drawing", "Introduction to Building (IBC)"]);
  assert.ok(TC1_FIRST_TERM_SUBJECTS.includes("Fashion & Design"));
});

test("TC1 curriculum exact-matches catalogue names and reports missing or ambiguous equivalents without guessing", () => {
  const result = mapExactSubjects([{ id: "1", name: "English Language" }, { id: "2", name: "Religious and Moral Education" }], ["English Language", "RME"]);
  assert.equal(result.mapped.length, 1);
  assert.deepEqual(result.missing, ["RME"]);
});

test("the curriculum preset is limited to TC1 class labels", () => {
  assert.equal(isTc1Class("TC1"), true);
  assert.equal(isTc1Class(" TC 1 "), true);
  assert.equal(isTc1Class("TC2"), false);
  assert.equal(isTc1Class("JSS 1"), false);
});
