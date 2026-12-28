import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { registerMainAdminRoutes } from "../server/main-admin-routes.js";

const state = { students: [], classes: [], sessions: [], departments: [], enrollments: [], armAudits: [], departmentAssignments: [], continuations: [], academicRecords: [], failContinuation: false };
let server, origin;
const student = { id: "student-1", studentId: "SJ-001", firstName: "Ada", middleName: "Grace", lastName: "Okafor", status: "ACTIVE", userId: "portal-user" };
const matches = (row, where = {}) => Object.entries(where).every(([key, expected]) => {
  if (expected && typeof expected === "object" && "in" in expected) return expected.in.includes(row[key]);
  if (expected && typeof expected === "object" && "not" in expected) return row[key] !== expected.not;
  if (key === "targetEnrollment") return state.enrollments.some(enrollment => enrollment.id === row.targetEnrollmentId && matches(enrollment, expected));
  return row[key] === expected;
});
const prisma = {
  student: {
    findUnique: async ({ where }) => structuredClone(state.students.find(row => matches(row, where)) || null)
  },
  class: { findMany: async () => structuredClone(state.classes) },
  session: {
    findMany: async () => structuredClone(state.sessions),
    findUnique: async ({ where }) => structuredClone(state.sessions.find(row => matches(row, where)) || null)
  },
  department: {
    findMany: async () => structuredClone(state.departments),
    findUnique: async ({ where }) => structuredClone(state.departments.find(row => matches(row, where)) || null)
  },
  enrollment: {
    findMany: async ({ where = {} } = {}) => structuredClone(state.enrollments.filter(row => matches(row, where)).sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt))),
    create: async ({ data }) => {
      if (state.enrollments.some(row => row.studentId === data.studentId && row.sessionId === data.sessionId)) { const error = new Error("unique enrollment"); error.code = "P2002"; throw error; }
      const row = { id: `enrollment-${state.enrollments.length + 1}`, createdAt: new Date(), ...data };
      state.enrollments.push(row); return structuredClone(row);
    }
  },
  enrollmentArmAudit: {
    create: async ({ data }) => { const row = { id: `arm-audit-${state.armAudits.length + 1}`, ...data }; state.armAudits.push(row); return structuredClone(row); }
  },
  studentDepartmentAssignment: {
    findUnique: async ({ where }) => structuredClone(state.departmentAssignments.find(row => row.enrollmentId === where.enrollmentId_term.enrollmentId && row.term === where.enrollmentId_term.term) || null),
    create: async ({ data }) => { const row = { id: `department-assignment-${state.departmentAssignments.length + 1}`, ...data }; state.departmentAssignments.push(row); return structuredClone(row); }
  },
  studentContinuation: {
    findMany: async ({ where = {} } = {}) => structuredClone(state.continuations.filter(row => matches(row, where)).map(row => ({ ...row, targetEnrollment: state.enrollments.find(enrollment => enrollment.id === row.targetEnrollmentId) }))),
    create: async ({ data }) => {
      if (state.failContinuation) throw new Error("simulated continuation audit failure");
      const row = { id: `continuation-${state.continuations.length + 1}`, createdAt: new Date(), ...data };
      state.continuations.push(row); return structuredClone({ ...row, targetEnrollment: state.enrollments.find(enrollment => enrollment.id === row.targetEnrollmentId) });
    }
  },
  $queryRaw: async () => [],
  $transaction: async callback => {
    const snapshot = structuredClone({ enrollments: state.enrollments, armAudits: state.armAudits, departmentAssignments: state.departmentAssignments, continuations: state.continuations });
    try { return await callback(prisma); }
    catch (error) { state.enrollments = snapshot.enrollments; state.armAudits = snapshot.armAudits; state.departmentAssignments = snapshot.departmentAssignments; state.continuations = snapshot.continuations; throw error; }
  }
};
const auth = (req, res, next) => {
  const role = req.get("x-role");
  if (!role) return res.status(401).json({ error: "Authentication required" });
  req.user = { sub: req.get("x-actor") || "admin-1", role }; next();
};
const requirePermission = () => (req, res, next) => req.user.role === "ADMIN" || req.get("x-permission") === "yes" ? next() : res.status(403).json({ error: "FORBIDDEN" });

before(async () => {
  const app = express(); app.use(express.json());
  registerMainAdminRoutes(app, prisma, auth, requirePermission, async () => []);
  server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  state.students = [structuredClone(student)];
  state.classes = [{ id: "jss3", name: "JSS 3" }, { id: "tc1", name: "TC1" }];
  state.sessions = [{ id: "session-1", name: "2025/2026", startDate: new Date("2025-09-01") }, { id: "session-2", name: "2026/2027", startDate: new Date("2026-09-01") }];
  state.departments = [{ id: "building", name: "Building Department" }, { id: "computer", name: "Computer Department" }];
  state.enrollments = [{ id: "source-enrollment", studentId: student.id, classId: "jss3", sessionId: "session-1", status: "COMPLETED", createdAt: new Date("2026-06-01") }];
  state.departmentAssignments = []; state.armAudits = []; state.continuations = []; state.academicRecords = [{ id: "old-result", studentId: student.id, totalScore: 88 }]; state.failContinuation = false;
});
const call = (path, role = "ADMIN", body, actor = "admin-1", permission = true) => fetch(origin + path, { method: body ? "POST" : "GET", headers: { "x-role": role, "x-actor": actor, ...(permission ? { "x-permission": "yes" } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
const valid = { studentId: student.id, sessionId: "session-2", departmentId: "building", transitionDate: "2026-09-01", reason: "Approved JSS3 to TC1 continuation" };

test("Admin continues the existing JSS3 student into TC1 and preserves profile, ID, account and academic history", async () => {
  const response = await call("/api/admin/student-continuations", "ADMIN", valid);
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.studentId, "SJ-001"); assert.equal(result.continuation.authorizedByUserId, "admin-1");
  assert.equal(result.continuation.sourceEnrollmentId, "source-enrollment");
  assert.equal(result.continuation.targetEnrollmentId, result.enrollment.id);
  assert.equal(result.continuation.departmentId, "building");
  assert.equal(result.continuation.reason, valid.reason);
  assert.equal(result.enrollment.classId, "tc1"); assert.equal(result.enrollment.status, "ENROLLED");
  assert.equal(result.enrollment.arm, "A"); assert.equal(state.armAudits[0].newArm, "A");
  assert.equal(state.students[0].studentId, "SJ-001"); assert.equal(state.students[0].userId, "portal-user");
  assert.equal(state.enrollments.find(row => row.id === "source-enrollment").status, "COMPLETED");
  assert.deepEqual(state.academicRecords, [{ id: "old-result", studentId: student.id, totalScore: 88 }]);
  assert.equal(state.continuations.length, 1); assert.equal(state.continuations[0].authorizedByUserId, "admin-1");
  assert.equal(result.departmentPending, true);
  assert.deepEqual(state.departmentAssignments.map(row => [row.enrollmentId, row.term, row.departmentId]), [[result.enrollment.id, "SECOND", "building"], [result.enrollment.id, "THIRD", "building"]]);
});

test("exact retries replay the continuation; different duplicate requests are rejected", async () => {
  const first = await call("/api/admin/student-continuations", "ADMIN", valid); assert.equal(first.status, 201);
  const retry = await call("/api/admin/student-continuations", "ADMIN", valid); assert.equal(retry.status, 200);
  assert.equal((await retry.json()).replay, true); assert.equal(state.enrollments.length, 2); assert.equal(state.continuations.length, 1); assert.equal(state.departmentAssignments.length, 2);
  const changed = await call("/api/admin/student-continuations", "ADMIN", { ...valid, reason: "Different reason" }); assert.equal(changed.status, 409);
});

test("conflicting destination enrollment prevents continuation", async () => {
  state.enrollments.push({ id: "already-enrolled", studentId: student.id, classId: "tc1", sessionId: "session-2", status: "ENROLLED", createdAt: new Date() });
  const response = await call("/api/admin/student-continuations", "ADMIN", valid);
  assert.equal(response.status, 409); assert.equal(state.continuations.length, 0);
});

test("missing and invalid destination data are rejected", async () => {
  assert.equal((await call("/api/admin/student-continuations", "ADMIN", { ...valid, departmentId: "" })).status, 400);
  assert.equal((await call("/api/admin/student-continuations", "ADMIN", { ...valid, transitionDate: "2026-02-30" })).status, 400);
  assert.equal((await call("/api/admin/student-continuations", "ADMIN", { ...valid, sessionId: "missing" })).status, 404);
  assert.equal((await call("/api/admin/student-continuations", "ADMIN", { ...valid, departmentId: "missing" })).status, 404);
});

test("continuation options and writes are Admin-only", async () => {
  assert.equal((await call("/api/admin/student-continuations/options", "STAFF", undefined, "staff-1", true)).status, 403);
  assert.equal((await call("/api/admin/student-continuations", "STAFF", valid, "staff-1", true)).status, 403);
  assert.equal(state.enrollments.length, 1);
});

test("continuation transaction rolls back the destination enrollment if its record cannot be written", async () => {
  state.failContinuation = true;
  const response = await call("/api/admin/student-continuations", "ADMIN", valid);
  assert.equal(response.status, 500);
  assert.equal(state.enrollments.length, 1); assert.equal(state.continuations.length, 0); assert.equal(state.departmentAssignments.length, 0);
  assert.equal(state.armAudits.length, 0);
});
