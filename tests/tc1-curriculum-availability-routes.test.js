import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { registerTc1CurriculumAvailabilityRoutes } from "../server/tc1-curriculum-availability-routes.js";
import { TC1_FIRST_TERM_CATALOGUE_ALIASES, TC1_FIRST_TERM_SUBJECTS } from "../server/technical-curriculum.js";

const path = "/api/admin/results/classes/tc1/curriculum/tc1-first-term/availability";
const requestId = "d54b71b7-6a2d-47ce-b7e9-41de3c7922e6";

async function harness({ blockedBy = null } = {}) {
  const state = {
    subjects: TC1_FIRST_TERM_SUBJECTS.map((name, index) => ({ id: `subject-${index + 1}`, name: TC1_FIRST_TERM_CATALOGUE_ALIASES[name] || name, isActive: true })),
    requirements: [], availability: [], audits: [], blockedBy
  };
  const matches = (row, where) => Object.entries(where || {}).every(([key, value]) => {
    if (key === "subjectId" && value?.in) return value.in.includes(row.subjectId);
    if (key === "sessionId_subjectId") return row.sessionId === value.sessionId && row.subjectId === value.subjectId;
    return row[key] === value;
  });
  const prisma = {
    session: { findUnique: async ({ where }) => where.id === "session-1" || where.id === "session-2" ? { id: where.id } : null },
    class: { findMany: async () => [{ id: "tc1", name: "TC1" }] },
    subject: { findMany: async () => structuredClone(state.subjects) },
    classSubjectRequirement: {
      findMany: async ({ where }) => state.requirements.filter(row => matches(row, where)),
      findFirst: async ({ where }) => state.requirements.find(row => matches(row, where)) || null
    },
    tc1CurriculumSubjectAvailability: {
      findMany: async ({ where }) => state.availability.filter(row => matches(row, where)),
      findUnique: async ({ where }) => state.availability.find(row => matches(row, where)) || null,
      upsert: async ({ where, create, update }) => {
        let row = state.availability.find(item => matches(item, where));
        if (row) Object.assign(row, update, { updatedAt: new Date("2026-12-24T12:00:00Z") });
        else { row = { id: `availability-${state.availability.length + 1}`, ...create, createdAt: new Date("2026-12-24T12:00:00Z"), updatedAt: new Date("2026-12-24T12:00:00Z") }; state.availability.push(row); }
        return structuredClone(row);
      }
    },
    tc1CurriculumSubjectAvailabilityAudit: {
      findMany: async ({ where }) => state.audits.filter(row => matches(row, where)).sort((a, b) => b.createdAt - a.createdAt).map(row => ({ ...structuredClone(row), actor: { id: row.actorUserId, username: "admin-user", email: "admin@example.test" } })),
      findUnique: async ({ where }) => state.audits.find(row => matches(row, where)) || null,
      create: async ({ data }) => { const row = { id: `audit-${state.audits.length + 1}`, createdAt: new Date("2026-12-24T12:00:00Z"), ...data }; state.audits.push(row); return structuredClone(row); }
    },
    studentSubjectRegistration: { findFirst: async () => state.blockedBy === "registration" ? { id: "registration" } : null },
    studentSubjectResult: { findFirst: async () => state.blockedBy === "result" ? { id: "result" } : null },
    resultSubmission: { findFirst: async () => state.blockedBy === "submission" ? { id: "submission", status: "SUBMITTED" } : null },
    classResultPublication: { findFirst: async () => state.blockedBy === "publication" ? { id: "publication" } : null }
  };
  const app = express(); app.use(express.json());
  const admin = [(req, res, next) => req.user.role === "ADMIN" ? next() : res.sendStatus(403)];
  app.use((req, _res, next) => { req.user = { role: req.headers.get ? "ADMIN" : (req.headers["x-role"] || "ADMIN"), sub: "admin-1" }; next(); });
  registerTc1CurriculumAvailabilityRoutes(app, prisma, {
    admin,
    serializable: (_db, work) => work(prisma),
    fail: (res, error) => res.status(500).json({ error: error.message })
  });
  const server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  for (const subject of state.subjects) state.requirements.push({ id: `requirement-${subject.id}`, classId: "tc1", sessionId: "session-1", subjectId: subject.id, term: "FIRST", departmentId: null, scopeKey: "TC1_FIRST_COMPULSORY" });
  return {
    state,
    call: (url = path, { role = "ADMIN", method = "GET", body, query = "?sessionId=session-1" } = {}) => fetch(`${origin}${url}${method === "GET" ? query : ""}`, { method, headers: { "content-type": "application/json", "x-role": role }, ...(body ? { body: JSON.stringify(body) } : {}) }),
    close: () => new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  };
}

const change = (overrides = {}) => ({ sessionId: "session-1", subjectId: "subject-1", isOffered: false, reason: "Subject will not be taught this term", requestId, ...overrides });

test("availability changes require Admin access, a valid state, and a meaningful reason", async () => {
  const h = await harness();
  try {
    assert.equal((await h.call(path, { role: "STAFF", method: "POST", body: change() })).status, 403);
    assert.equal((await h.call(path, { method: "POST", body: change({ reason: "short" }) })).status, 400);
    assert.equal((await h.call(path, { method: "POST", body: change({ isOffered: "false" }) })).status, 400);
    assert.equal(h.state.audits.length, 0);
  } finally { await h.close(); }
});

test("change and restoration are scoped to session and subject and retain complete audit history", async () => {
  const h = await harness();
  try {
    const first = await h.call(path, { method: "POST", body: change() });
    assert.equal(first.status, 201);
    const firstBody = await first.json();
    assert.equal(firstBody.change.actorUserId, "admin-1");
    assert.equal(firstBody.change.sessionId, "session-1");
    assert.equal(firstBody.change.subjectId, "subject-1");
    assert.equal(firstBody.change.previousIsOffered, true);
    assert.equal(firstBody.change.newIsOffered, false);
    assert.equal(firstBody.change.reason, "Subject will not be taught this term");
    assert.ok(firstBody.change.createdAt);

    const get = await h.call(); const view = await get.json();
    assert.equal(view.subjects.find(row => row.subjectId === "subject-1").isOffered, false);
    assert.equal(view.subjects.find(row => row.subjectId === "subject-2").isOffered, true);
    assert.equal(view.subjects.find(row => row.subjectId === "subject-1").history[0].actor.username, "admin-user");

    const restored = await h.call(path, { method: "POST", body: change({ isOffered: true, reason: "Subject is available again", requestId: "a34b71b7-6a2d-47ce-b7e9-41de3c7922e6" }) });
    assert.equal(restored.status, 201);
    assert.equal(h.state.requirements.length, 23);
    assert.equal(h.state.availability.length, 1);
    assert.equal(h.state.availability[0].isOffered, true);
    assert.equal(h.state.audits.length, 2);
    assert.equal(h.state.audits[1].previousIsOffered, false);
    assert.equal(h.state.audits[1].newIsOffered, true);

    h.state.requirements.push({ id: "requirement-session-2-subject-1", classId: "tc1", sessionId: "session-2", subjectId: "subject-1", term: "FIRST", departmentId: null, scopeKey: "TC1_FIRST_COMPULSORY" });
    const otherSession = await h.call(path, { method: "POST", body: change({ sessionId: "session-2", reason: "Separate destination session", requestId: "b34b71b7-6a2d-47ce-b7e9-41de3c7922e6" }) });
    assert.equal(otherSession.status, 201);
    assert.equal(h.state.availability.length, 2);
    assert.equal(h.state.availability.find(row => row.sessionId === "session-1").isOffered, true);
    assert.equal(h.state.availability.find(row => row.sessionId === "session-2").isOffered, false);
    assert.equal(h.state.subjects[0].name, TC1_FIRST_TERM_CATALOGUE_ALIASES[TC1_FIRST_TERM_SUBJECTS[0]] || TC1_FIRST_TERM_SUBJECTS[0]);
  } finally { await h.close(); }
});

for (const blocker of ["registration", "result", "submission", "publication"]) {
  test(`marking a subject not offered is blocked when ${blocker} records exist`, async () => {
    const h = await harness({ blockedBy: blocker });
    try {
      const response = await h.call(path, { method: "POST", body: change() });
      assert.equal(response.status, 409);
      assert.equal(h.state.availability.length, 0);
      assert.equal(h.state.audits.length, 0);
      assert.equal(h.state.requirements.length, 23);
    } finally { await h.close(); }
  });
}
