import test from "node:test";
import assert from "node:assert/strict";
import { ensureTc1FirstTermCurriculum, filterNotOfferedTc1FirstTermRequirements } from "../server/tc1-first-term-curriculum.js";
import { TC1_FIRST_TERM_CATALOGUE_ALIASES, TC1_FIRST_TERM_SUBJECTS } from "../server/technical-curriculum.js";

function makeDb({ sessions = [{ id: "s1" }, { id: "s2" }], classes = [{ id: "tc1", name: "TC1" }], subjects = TC1_FIRST_TERM_SUBJECTS.map((name, index) => ({ id: `subject-${index + 1}`, name: TC1_FIRST_TERM_CATALOGUE_ALIASES[name] || name, isActive: true })) } = {}) {
  const state = { sessions: structuredClone(sessions), classes: structuredClone(classes), subjects: structuredClone(subjects), requirements: [], registrations: [{ id: "registration-before" }], scores: [{ id: "score-before" }], results: [{ id: "result-before" }], payments: [{ id: "payment-before" }], accounts: [{ id: "account-before" }], students: [{ id: "student-before" }] };
  const prisma = {
    session: { findUnique: async ({ where }) => state.sessions.find(row => row.id === where.id) || null },
    class: { findMany: async () => structuredClone(state.classes) },
    subject: { findMany: async () => structuredClone(state.subjects) },
    classSubjectRequirement: {
      findMany: async ({ where }) => state.requirements.filter(row => row.classId === where.classId && row.sessionId === where.sessionId && (row.term == null || row.term === "FIRST")),
      create: async ({ data }) => {
        if (state.requirements.some(row => row.classId === data.classId && row.sessionId === data.sessionId && row.subjectId === data.subjectId && row.scopeKey === data.scopeKey)) throw Object.assign(new Error("duplicate"), { code: "P2002" });
        const row = { id: `requirement-${state.requirements.length + 1}`, ...structuredClone(data) };
        state.requirements.push(row);
        return row;
      }
    }
  };
  return { state, prisma };
}

test("all 23 approved subjects are added for every existing session and retries are idempotent", async () => {
  const { state, prisma } = makeDb();
  for (const session of state.sessions) {
    const first = await ensureTc1FirstTermCurriculum(prisma, session.id);
    assert.equal(first.configured, 23);
    assert.equal(first.created, 23);
    const retry = await ensureTc1FirstTermCurriculum(prisma, session.id);
    assert.equal(retry.created, 0);
  }
  assert.equal(state.requirements.length, 46);
  assert.deepEqual(new Set(state.requirements.map(row => row.sessionId)), new Set(["s1", "s2"]));
  assert.ok(state.requirements.every(row => row.term === "FIRST" && row.departmentId === null && row.scopeKey === "FIRST:COMMON"));
  for (const session of state.sessions) assert.equal(state.requirements.filter(row => row.sessionId === session.id).length, 23);
  assert.deepEqual(state.registrations, [{ id: "registration-before" }]);
  assert.deepEqual(state.scores, [{ id: "score-before" }]);
  assert.deepEqual(state.results, [{ id: "result-before" }]);
  assert.deepEqual(state.payments, [{ id: "payment-before" }]);
  assert.deepEqual(state.accounts, [{ id: "account-before" }]);
  assert.deepEqual(state.students, [{ id: "student-before" }]);
});

test("Not Offered filtering uses TC1, selected First Term, and null-department context", () => {
  const notOfferedSubjectIds = new Set(["common", "legacy-common", "department"]);
  const requirements = [
    { subjectId: "common", term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON" },
    { subjectId: "legacy-common", term: null, departmentId: null, scopeKey: "LEGACY" },
    { subjectId: "department", term: "FIRST", departmentId: "building", scopeKey: "FIRST:DEPARTMENT:building" },
    { subjectId: "later", term: "SECOND", departmentId: null, scopeKey: "SECOND:COMMON" }
  ];
  const filtered = filterNotOfferedTc1FirstTermRequirements(requirements, { className: "TC1", term: "FIRST", notOfferedSubjectIds });
  assert.deepEqual(filtered.map(row => row.subjectId), ["department", "later"]);
  assert.deepEqual(filterNotOfferedTc1FirstTermRequirements(requirements, { className: "TC2", term: "FIRST", notOfferedSubjectIds }).map(row => row.subjectId), requirements.map(row => row.subjectId));
  assert.deepEqual(filterNotOfferedTc1FirstTermRequirements(requirements, { className: "TC1", term: "SECOND", notOfferedSubjectIds }).map(row => row.subjectId), requirements.map(row => row.subjectId));
});

test("missing and ambiguous active subject matches fail before creating any requirement", async () => {
  const base = makeDb();
  const missing = makeDb({ subjects: base.state.subjects.filter(row => row.name !== (TC1_FIRST_TERM_CATALOGUE_ALIASES.Mathematics || "Mathematics")) });
  await assert.rejects(ensureTc1FirstTermCurriculum(missing.prisma, "s1"), error => error.code === "TC1_CURRICULUM_INVALID" && error.missingSubjects.includes("Mathematics"));
  assert.equal(missing.state.requirements.length, 0);

  const ambiguous = makeDb({ subjects: [...base.state.subjects, { id: "duplicate-math", name: "mathematics", isActive: true }] });
  await assert.rejects(ensureTc1FirstTermCurriculum(ambiguous.prisma, "s1"), error => error.code === "TC1_CURRICULUM_INVALID" && error.ambiguousSubjects.some(row => row.requiredName === "Mathematics"));
  assert.equal(ambiguous.state.requirements.length, 0);
});

test("missing or ambiguous TC1 classes and missing sessions fail safely", async () => {
  const noClass = makeDb({ classes: [] });
  await assert.rejects(ensureTc1FirstTermCurriculum(noClass.prisma, "s1"), /TC1 class is missing/);
  const multipleClasses = makeDb({ classes: [{ id: "tc1a", name: "TC1" }, { id: "tc1b", name: "TC 1" }] });
  await assert.rejects(ensureTc1FirstTermCurriculum(multipleClasses.prisma, "s1"), /TC1 class is ambiguous/);
  const noSession = makeDb();
  await assert.rejects(ensureTc1FirstTermCurriculum(noSession.prisma, "missing-session"), /target academic session was not found/);
});
