import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { loadTermClassResults } from "../server/term-class-ranking.js";

function fixture({ classId = "class-a", className = classId, sessionId = "session-a", term = "FIRST", published = true, notOffered = [] } = {}) {
  const period = { id: `${sessionId}-${term}`, sessionId, term, session: { id: sessionId, name: sessionId } };
  const students = ["a", "b", "c", "incomplete", "low"].map((studentId, index) => ({ id: `en-${studentId}`, enrollmentId: `en-${studentId}`, classId, sessionId, status: "ENROLLED", arm: index % 2 ? "B" : "A", student: { id: studentId, studentId, firstName: studentId, lastName: "Student" }, departmentAssignments: [] }));
  const subjects = [{ id: "math", name: "Math" }, { id: "science", name: "Science" }, { id: "not-taught", name: "Not Taught" }, { id: "not-required", name: "Not Required" }];
  const requirements = subjects.slice(0, 3).map(subject => ({ classId, sessionId, subjectId: subject.id, term: className === "TC1" ? "FIRST" : null, departmentId: null, scopeKey: className === "TC1" ? "FIRST:COMMON" : "LEGACY", subject }));
  const registrations = students.flatMap(student => ["math", "science", "not-taught"].map(subjectId => ({ enrollmentId: student.enrollmentId, classId, sessionId, term, status: "REGISTERED", subject: subjects.find(row => row.id === subjectId), subjectId, departmentId: null })));
  const rows = { a: [90, 80], b: [85, 85], c: [75, 75], incomplete: [75, null], low: [60, 60] };
  const results = students.flatMap(student => rows[student.student.id].map((score, index) => score == null ? null : ({ id: `${student.student.id}-${index}`, enrollmentId: student.enrollmentId, studentId: student.student.id, classId, sessionId, resultPeriodId: period.id, subjectId: index ? "science" : "math", attendance: "PRESENT", ca1Score: 10, ca2Score: 10, ca3Score: 10, ca4Score: 10, caScore: 40, examScore: score - 40, totalScore: score, grade: "A", position: student.student.id === "a" ? 1 : 2, submission: { status: "APPROVED" } }))).filter(Boolean);
  const db = {
    resultPeriod: { findUnique: async () => period },
    classResultPublication: { findFirst: async () => published ? { id: "publication" } : null },
    class: { findUnique: async () => ({ id: classId, name: className }) },
    enrollment: { findMany: async ({ where }) => students.filter(row => !where.arm || row.arm === where.arm) },
    classSubjectRequirement: { findMany: async () => requirements },
    studentSubjectRegistration: { findMany: async () => registrations },
    studentSubjectResult: { findMany: async ({ where }) => results.filter(row => row.resultPeriodId === where.resultPeriodId && row.classId === where.classId) },
    resultSubjectExemption: { findMany: async () => [{ requirement: { subjectId: "not-taught" } }] },
    tc1CurriculumSubjectAvailability: { findMany: async ({ where }) => notOffered.filter(subjectId => where.subjectId.in.includes(subjectId)).map(subjectId => ({ subjectId })) }
  };
  return { db, period, results, students };
}

test("term class ranking uses full registered subject averages, ties and competition positions", async () => {
  const { db } = fixture();
  const result = await loadTermClassResults(db, { periodId: "session-a-FIRST", classId: "class-a" });
  const byId = Object.fromEntries(result.students.map(student => [student.id, student]));
  assert.equal(byId.a.summary.average, 85);
  assert.equal(byId.a.summary.positionNumber, 1);
  assert.equal(byId.a.summary.overallPosition, "1st of 4");
  assert.equal(byId.b.summary.average, 85);
  assert.equal(byId.b.summary.positionNumber, 1);
  assert.equal(byId.c.summary.positionNumber, 3);
  
  assert.equal(byId.incomplete.summary.overallPosition, null);
  
  assert.equal(byId.a.results.find(row => row.subjectId === "not-taught").notTaught, true);
  assert.equal(byId.a.results.some(row => row.subjectId === "not-required"), false);
  assert.equal(byId.a.results.find(row => row.subjectId === "math").position, 1);
});

test("arm-specific class results exclude the other arm before competition positions are calculated", async () => {
  const { db } = fixture({ className: "TC1" });
  const result = await loadTermClassResults(db, { periodId: "session-a-FIRST", classId: "class-a", arm: "A" });
  assert.equal(result.students.length, 3);
  assert.equal(result.students.every(student => student.arm === "A"), true);
  assert.equal(result.students.every(student => student.summary.classSize === 3), true);
});

test("published result and print rows are alphabetical while score-based positions remain unchanged", async () => {
  const { db, students } = fixture();
  const source = Object.fromEntries(students.map(row => [row.student.id, row.student]));
  source.a.firstName = "Zara"; source.a.middleName = "A"; source.a.lastName = "Same";
  source.b.firstName = "Ada"; source.b.middleName = "Z"; source.b.lastName = "Same";
  source.c.firstName = "Ada"; source.c.middleName = "A"; source.c.lastName = "Same";
  const sorted = (await loadTermClassResults(db, { periodId: "session-a-FIRST", classId: "class-a" })).students;
  assert.deepEqual(sorted.slice(0, 3).map(student => student.id), ["c", "b", "a"]);
  const byId = Object.fromEntries(sorted.map(student => [student.id, student]));
  assert.equal(byId.a.summary.positionNumber, 1);
  assert.equal(byId.b.summary.positionNumber, 1);
  assert.equal(byId.c.summary.positionNumber, 3);
});

test("class, session and term partitions are supplied independently and unpublished classes have no positions", async () => {
  const first = fixture({ classId: "class-a", sessionId: "s1", term: "FIRST" });
  const second = fixture({ classId: "class-b", sessionId: "s1", term: "FIRST" });
  const third = fixture({ classId: "class-a", sessionId: "s2", term: "FIRST" });
  const fourth = fixture({ classId: "class-a", sessionId: "s1", term: "SECOND" });
  for (const [item, classId] of [[first, "class-a"], [second, "class-b"], [third, "class-a"], [fourth, "class-a"]]) {
    const ranked = await loadTermClassResults(item.db, { periodId: item.period.id, classId });
    assert.equal(ranked.students.find(student => student.id === "a").summary.positionNumber, 1);
  }
  const unpublished = fixture({ published: false });
  const ranked = await loadTermClassResults(unpublished.db, { periodId: unpublished.period.id, classId: "class-a" });
  assert.equal(ranked.students.every(student => student.summary.overallPosition == null), true);
});

test("not offered TC1 First Term subjects are excluded from completion, totals, averages, grades and positions", async () => {
  const { db } = fixture({ className: "TC1", notOffered: ["math"] });
  const result = await loadTermClassResults(db, { periodId: "session-a-FIRST", classId: "class-a" });
  const student = result.students.find(row => row.id === "a");
  assert.deepEqual(student.results.map(row => row.subjectId), ["science", "not-taught"]);
  assert.equal(student.complete, true);
  assert.equal(student.summary.average, 80);
  assert.equal(student.summary.totalMarks, 80);
  assert.equal(student.summary.positionNumber, 2);
});

test("portal, report cards, Admin preview, whole-school printing and broadsheet use shared ranking fields", async () => {
  const [resultRoutes, cardRoutes, portal, renderer, admin] = await Promise.all([
    readFile(new URL("../server/result-routes.js", import.meta.url), "utf8"),
    readFile(new URL("../server/phase5-routes.js", import.meta.url), "utf8"),
    readFile(new URL("../public/js/student-results.js", import.meta.url), "utf8"),
    readFile(new URL("../public/js/official-report.js", import.meta.url), "utf8"),
    readFile(new URL("../public/js/admin.js", import.meta.url), "utf8")
  ]);
  assert.match(resultRoutes, /loadTermClassResults\(prisma, \{ periodId: result\.resultPeriodId, classId: result\.enrollment\.classId, arm: result\.enrollment\.arm \|\| null \}\)/);
  assert.match(resultRoutes, /overallPosition: ranked\.get/);
  assert.match(resultRoutes, /students: classTerm\.students/);
  assert.equal((cardRoutes.match(/loadTermClassResults\(prisma, \{ periodId: period\.id, classId: enrollment\.classId, arm: enrollment\.arm \|\| null \}\)/g) || []).length, 2);
  assert.match(portal, /positionTitle\.textContent = "Position in Class"/);
  assert.match(renderer, /"overallPosition","Position in Class"/);
  assert.match(admin, /<th>POSITION IN CLASS<\/th>/);
  assert.match(admin, /student\.summary\.positionNumber/);
});
