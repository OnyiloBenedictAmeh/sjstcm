import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { calculateTermAverage } from "../public/js/student-results.js";

test("term average counts only complete present scores and reports excluded absences and incompletes", () => {
  const result = calculateTermAverage([
    { attendance: "PRESENT", totalScore: 80 },
    { attendance: "PRESENT", totalScore: 60 },
    { attendance: "ABSENT", totalScore: null },
    { attendance: "PRESENT", totalScore: null }
  ]);
  assert.equal(result.average, 70);
  assert.equal(result.eligibleCount, 2);
  assert.equal(result.absentCount, 1);
  assert.equal(result.incompleteCount, 1);
});

test("term average is unavailable when no complete present subjects are eligible", () => {
  assert.deepEqual(calculateTermAverage([{ attendance: "ABSENT", totalScore: null }]), { average: null, eligibleCount: 0, absentCount: 1, incompleteCount: 0 });
});

test("Student Portal separates published term results from legacy AcademicRecord history", async () => {
  const [html, js] = await Promise.all([
    readFile(new URL("../public/student/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/js/student-results.js", import.meta.url), "utf8")
  ]);
  assert.match(html, /id="term-results-session"/);
  assert.match(html, /id="term-results-term"/);
  assert.match(html, /js\/student-results\.js/);
  assert.match(html, /Legacy academic records/);
  for (const field of ["CA1 / 10", "CA2 / 10", "CA3 / 10", "CA4 / 10", "CA subtotal / 40", "Examination / 60", "Total / 100", "Grade", "Position"]) assert.ok(js.includes(field), `missing result column: ${field}`);
  assert.ok(js.includes("/api/student/results?"));
  assert.match(js, /school has not defined how absent, exempt or incomplete subjects affect an official average/);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML/);
});

test("official result-card printing calls the protected identity-scoped card endpoint", async () => {
  const [html, js] = await Promise.all([
    readFile(new URL("../public/student/index.html", import.meta.url), "utf8"),
    readFile(new URL("../public/js/student-results.js", import.meta.url), "utf8")
  ]);
  assert.match(html, /id="official-result-card"/);
  assert.match(js, /api\/student\/results\/card\?/);
  assert.match(js, /window\.open/);
  assert.match(js, /credentials: "include"/);
  assert.match(js, /response\.ok/);
  assert.match(js, /payment authorization/);
  assert.match(js, /textContent/);
  assert.doesNotMatch(js, /innerHTML/);
});
