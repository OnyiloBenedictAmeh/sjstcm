import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { registerStudentArchiveRoutes } from "../server/student-archive-routes.js";

const state = { students: [], archive: null, audit: [], linkedRecords: [{ type: "result", score: 22 }, { type: "enrollment", status: "ENROLLED" }, { type: "payment", amount: 100 }], user: { id: "u72", isActive: true, sessionVersion: 0 } };
let server, origin;
const prisma = {
  student: { findUnique: async ({ where }) => structuredClone(state.students.find(s => s.id === where.id || s.studentId === where.studentId) || null) },
  $transaction: async work => work(prisma),
  $queryRaw: async (strings, ...values) => {
    const query = strings.join("?");
    if (query.includes('FROM "StudentArchiveAudit"')) return structuredClone(state.audit.map((row, index) => ({ ...row, actorUserId: "admin", createdAt: new Date(Date.UTC(2026, 11, 23, 0, index)) })));
    if (query.includes('FROM "StudentArchive"')) return state.archive && state.archive.studentId === values[0] ? [structuredClone(state.archive)] : [];
    return [];
  },
  $executeRaw: async (strings, ...values) => {
    const query = strings.join("?");
    if (query.includes('INSERT INTO "StudentArchive"')) state.archive = { id: values[0], studentId: values[1], canonicalStudentId: values[2], reason: values[3], priorStatus: values[4], priorAccountActive: values[5], archivedByUserId: values[6], restoredAt: null };
    else if (query.includes('UPDATE "StudentArchive"')) Object.assign(state.archive, query.includes('"restoredAt" = CURRENT_TIMESTAMP') ? { restoredAt: new Date(), restoredByUserId: values[0], restoreReason: values[1] } : { canonicalStudentId: values[0], reason: values[1], priorStatus: values[2], priorAccountActive: values[3], archivedByUserId: values[4], restoredAt: null });
    else if (query.includes('INSERT INTO "StudentArchiveAudit"')) state.audit.push({ action: query.includes("'ARCHIVED'") ? "ARCHIVED" : "RESTORED", reason: values[3], before: JSON.parse(values[4]), after: JSON.parse(values[5]) });
    return 1;
  },
  user: { update: async ({ data }) => { if (data.isActive !== undefined) state.user.isActive = data.isActive; if (data.sessionVersion?.increment) state.user.sessionVersion += data.sessionVersion.increment; return state.user; } }
};
prisma.student.update = async ({ where, data }) => { const student = state.students.find(row => row.id === where.id); Object.assign(student, data); return student; };
const auth = (req, res, next) => { const actor = req.get("x-actor"); if (!actor) return res.status(401).json({ error: "Auth required" }); req.user = { sub: actor, role: req.get("x-role") || "ADMIN" }; next(); };
const permission = key => (req, res, next) => key === "STUDENTS_MANAGE" && req.get("x-manage") === "yes" ? next() : res.status(403).json({ error: "Forbidden" });
before(async () => {
  state.students = [{ id: "s71", studentId: "SJSTCM/0071", firstName: "ZEGE", lastName: "RAYMOND", status: "ACTIVE" }, { id: "s72", studentId: "SJSTCM/0072", firstName: "ZEGE", lastName: "RAYMOND", status: "ACTIVE", userId: "u72", user: state.user }];
  state.archive = null; state.audit = []; state.user.isActive = true; state.user.sessionVersion = 0;
  const app = express(); app.use(express.json()); registerStudentArchiveRoutes(app, prisma, auth, permission); server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
const call = (path, actor, manage, body, role = "ADMIN") => fetch(origin + path, { method: "POST", headers: { ...(actor ? { "x-actor": actor } : {}), ...(manage ? { "x-manage": "yes" } : {}), ...(role ? { "x-role": role } : {}), "content-type": "application/json" }, body: JSON.stringify(body) });

test("authorized archive preserves links, writes before/after audit, is idempotent and reversible", async () => {
  const base = "/api/admin/students/s72/archive";
  assert.equal((await call(base, "staff", true, { confirm: true, canonicalPermanentId: "SJSTCM/0071", reason: "Not Admin" }, "STAFF")).status, 403);
  assert.equal((await call(base, "admin", false, { confirm: true, canonicalPermanentId: "SJSTCM/0071", reason: "Confirmed duplicate" })).status, 403);
  const archived = await call(base, "admin", true, { confirm: true, canonicalPermanentId: "SJSTCM/0071", reason: "School confirmed duplicate" });
  assert.equal(archived.status, 200);
  assert.equal(state.students[1].studentId, "SJSTCM/0072");
  assert.equal(state.students[1].status, "INACTIVE");
  assert.equal(state.user.isActive, false);
  assert.equal(state.user.sessionVersion, 1);
  assert.deepEqual(state.linkedRecords.map(row => row.type), ["result", "enrollment", "payment"]);
  assert.equal(state.audit[0].action, "ARCHIVED");
  assert.equal(state.audit[0].before.status, "ACTIVE");
  assert.equal(state.audit[0].after.status, "INACTIVE");
  const audit = await fetch(origin + "/api/admin/students/s72/archive/audit", { headers: { "x-actor": "admin", "x-role": "ADMIN", "x-manage": "yes" } });
  assert.equal((await audit.json()).length, 1);
  const replay = await call(base, "admin", true, { confirm: true, canonicalPermanentId: "SJSTCM/0071", reason: "School confirmed duplicate" });
  assert.equal((await replay.json()).replay, true);
  assert.equal(state.audit.length, 1);
  const restored = await call(base + "/restore", "admin", true, { confirm: true, reason: "Reversal reviewed" });
  assert.equal(restored.status, 200);
  assert.equal(state.students[1].status, "ACTIVE");
  assert.equal(state.user.isActive, true);
  assert.equal(state.user.sessionVersion, 2);
  assert.equal(state.audit[1].action, "RESTORED");
});
