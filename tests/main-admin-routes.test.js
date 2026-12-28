import test, { before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { registerMainAdminRoutes } from "../server/main-admin-routes.js";
import { TC1_FIRST_TERM_CATALOGUE_ALIASES, TC1_FIRST_TERM_SUBJECTS } from "../server/technical-curriculum.js";

let server, origin;
const db = { student: [], class: [], session: [], department: [], enrollment: [], enrollmentArmAudit: [], studentDepartmentAssignment: [], studentDepartmentAssignmentAudit: [], academicRecord: [], subject: [], classSubjectRequirement: [] };
const grants = { admin: [], studentView: ["STUDENTS_VIEW"], studentManage: ["STUDENTS_VIEW", "STUDENTS_MANAGE"], academicView: ["ACADEMICS_VIEW"], academicManage: ["ACADEMICS_VIEW", "ACADEMICS_MANAGE"], results: ["STUDENTS_VIEW", "RESULTS_REVIEW"], none: [] };
const match = (row, where = {}) => Object.entries(where).every(([key, value]) => key === "id" ? row.id === value : row[key] === value);
const model = name => ({
  findUnique: async ({ where, include, select }) => { const row = name === "studentDepartmentAssignment" && where.enrollmentId_term ? db[name].find(item => item.enrollmentId === where.enrollmentId_term.enrollmentId && item.term === where.enrollmentId_term.term) : db[name].find(item => match(item, where)); if (!row) return null; const copy = structuredClone(row); if (name === "session" && (include?._count || select?._count)) copy._count = { enrollments: db.enrollment.filter(e => e.sessionId === row.id).length, academicRecords: 0 }; if (name === "enrollment" && include?.class) copy.class = structuredClone(db.class.find(item => item.id === row.classId)); if (name === "enrollment" && include?.departmentAssignments) copy.departmentAssignments = db.studentDepartmentAssignment.filter(item => item.enrollmentId === row.id && (!include.departmentAssignments.where?.term || item.term === include.departmentAssignments.where.term)).map(item => structuredClone(item)); return copy; },
  findMany: async ({ where = {} } = {}) => db[name].filter(row => name === "session" && where.startDate ? row.startDate && row.endDate : match(row, where)).map(row => structuredClone(row)),
  create: async ({ data }) => {
    if (name === "enrollment" && db.enrollment.some(row => row.studentId === data.studentId && row.sessionId === data.sessionId)) { const e = new Error(); e.code = "P2002"; throw e; }
    if (name === "session" && db.session.some(row => row.name === data.name)) { const e = new Error(); e.code = "P2002"; throw e; }
    if (name === "classSubjectRequirement" && db.classSubjectRequirement.some(row => row.classId === data.classId && row.sessionId === data.sessionId && row.subjectId === data.subjectId && row.scopeKey === data.scopeKey)) { const e = new Error(); e.code = "P2002"; throw e; }
    if (name === "studentDepartmentAssignment" && db.studentDepartmentAssignment.some(row => row.enrollmentId === data.enrollmentId && row.term === data.term)) { const e = new Error(); e.code = "P2002"; throw e; }
    const row = { id: name + "-" + (db[name].length + 1), createdAt: new Date(), ...data }; db[name].push(row); return structuredClone(row);
  },
  update: async ({ where, data }) => { const row = db[name].find(item => item.id === where.id); if (!row) { const e = new Error(); e.code = "P2025"; throw e; } Object.assign(row, data); return structuredClone(row); },
  updateMany: async ({ where, data }) => { let count = 0; for (const row of db[name]) if ((!where.isCurrent || row.isCurrent) && (!where.id?.not || row.id !== where.id.not)) { Object.assign(row, data); count++; } return { count }; },
  delete: async ({ where }) => { db[name] = db[name].filter(row => row.id !== where.id); }
});
const prisma = Object.fromEntries(["student", "class", "session", "department", "enrollment", "enrollmentArmAudit", "studentDepartmentAssignment", "studentDepartmentAssignmentAudit", "academicRecord", "subject", "classSubjectRequirement"].map(name => [name, model(name)]));
prisma.$transaction = async work => {
  const snapshot = structuredClone(db);
  try { return await work(prisma); }
  catch (error) { for (const name of Object.keys(db)) db[name].splice(0, db[name].length, ...snapshot[name]); throw error; }
};
const auth = (req, res, next) => { if (!req.get("x-user")) return res.status(401).json({ error: "Authentication required" }); req.user = { sub: req.get("x-user"), role: req.get("x-user") === "admin" ? "ADMIN" : "STAFF" }; next(); };
const requirePermission = (...required) => async (req, res, next) => req.user.role === "ADMIN" || required.every(key => grants[req.user.sub]?.includes(key)) ? next() : res.status(403).json({ error: "FORBIDDEN" });

before(async () => {
  for (const rows of Object.values(db)) rows.splice(0);
  db.student.push({ id: "s1", studentId: "SJ-001", firstName: "Ada", lastName: "Okafor", status: "ACTIVE", userId: "secret-user", enrollments: [] });
  db.class.push({ id: "c1", name: "JSS 1" }, { id: "c2", name: "JSS 2" }, { id: "c3", name: "JSS 3" }, { id: "ss1", name: "SS1" }, { id: "ss2", name: "SS2" }, { id: "ss3", name: "SS3" }, { id: "tc1", name: "TC1" }, { id: "tc2", name: "TC2" }, { id: "tc3", name: "TC3" });
  db.department.push({ id: "d1", name: "Building Department" }, { id: "d2", name: "Computer Department" });
  db.session.push({ id: "y1", name: "2025/2026", isCurrent: true, startDate: new Date("2025-09-01"), endDate: new Date("2026-07-01") }, { id: "y2", name: "2026/2027", isCurrent: false, startDate: new Date("2026-09-01"), endDate: new Date("2027-07-01") });
  db.subject.push(...TC1_FIRST_TERM_SUBJECTS.map((name, index) => ({ id: `subject-${index + 1}`, name: TC1_FIRST_TERM_CATALOGUE_ALIASES[name] || name, isActive: true })));
  const app = express(); app.use(express.json()); registerMainAdminRoutes(app, prisma, auth, requirePermission, async id => grants[id] || []);
  server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); origin = "http://127.0.0.1:" + server.address().port;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
const call = (path, user, method = "GET", data) => fetch(origin + path, { method, headers: { ...(user ? { "x-user": user } : {}), ...(data ? { "content-type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined });

test("student profile and enrollment routes enforce permissions, hide user linkage and preserve records", async () => {
  assert.equal((await call("/api/admin/students/s1", null)).status, 401);
  assert.equal((await call("/api/admin/students/s1", "none")).status, 403);
  assert.equal((await call("/api/admin/students/s1/enrollments", "studentView", "POST", { classId: "c1" })).status, 403);
  const profile = await (await call("/api/admin/students/s1", "studentView")).json();
  assert.equal("userId" in profile, false); assert.equal(profile.hasPortalAccount, true);
  assert.equal((await call("/api/admin/students/s1/enrollments", "studentManage", "POST", { classId: "c1" })).status, 400);
  assert.equal((await call("/api/admin/students/s1/enrollments", "studentManage", "POST", { classId: "c1", sessionId: "y1" })).status, 201);
  assert.equal((await call("/api/admin/students/s1/enrollments", "studentManage", "POST", { classId: "c2", sessionId: "y1" })).status, 409);
  assert.equal((await call("/api/admin/students/s1/enrollments/transfer", "studentManage", "POST", { enrollmentId: "enrollment-1", classId: "c2", sessionId: "y2" })).status, 201);
  assert.equal(db.enrollment.length, 2); assert.equal(db.enrollment[0].status, "WITHDRAWN"); assert.equal(db.enrollment[1].status, "ENROLLED");
});

test("TC enrollment department requirements are term-specific and department edits are permissioned and audited", async () => {
  for (const id of ["tc-student", "tc3-student"]) db.student.push({ id, studentId: `SJ-${id}`, firstName: "Tech", lastName: "Student", status: "ACTIVE" });
  const pendingFirst = await call("/api/admin/students/tc-student/enrollments", "studentManage", "POST", { classId: "tc1", sessionId: "y1", term: "FIRST" });
  assert.equal(pendingFirst.status, 201, await pendingFirst.clone().text());
  assert.equal(db.studentDepartmentAssignment.some(row => row.enrollmentId === "enrollment-3"), false);
  assert.equal((await call("/api/admin/students/tc-student/enrollments", "studentManage", "POST", { classId: "tc1", sessionId: "y2", term: "SECOND" })).status, 400);
  assert.equal((await call("/api/admin/students/tc-student/enrollments", "studentManage", "POST", { classId: "tc2", sessionId: "y2", term: "SECOND" })).status, 400);
  const tc2 = await call("/api/admin/students/tc-student/enrollments", "studentManage", "POST", { classId: "tc2", sessionId: "y2", term: "SECOND", departmentId: "d1" });
  assert.equal(tc2.status, 201, await tc2.clone().text());
  const tc2Row = await tc2.json();
  assert.deepEqual(db.studentDepartmentAssignment.filter(row => row.enrollmentId === tc2Row.id).map(row => [row.term, row.departmentId]), [["SECOND", "d1"]]);
  assert.equal((await call(`/api/admin/students/tc-student/enrollments/${tc2Row.id}/department`, "studentView", "PATCH", { term: "SECOND", departmentId: "d2", reason: "Move department" })).status, 403);
  const updated = await call(`/api/admin/students/tc-student/enrollments/${tc2Row.id}/department`, "studentManage", "PATCH", { term: "SECOND", departmentId: "d2", reason: "Approved department change" });
  assert.equal(updated.status, 200, await updated.clone().text());
  assert.equal(db.studentDepartmentAssignment.find(row => row.enrollmentId === tc2Row.id && row.term === "SECOND").departmentId, "d2");
  assert.equal(db.studentDepartmentAssignmentAudit.length, 1);
  assert.equal(db.studentDepartmentAssignmentAudit[0].previousDepartmentId, "d1");
  assert.equal(db.studentDepartmentAssignmentAudit[0].newDepartmentId, "d2");
  assert.equal((await call("/api/admin/students/tc3-student/enrollments", "studentManage", "POST", { classId: "tc3", sessionId: "y1", departmentId: "d1", term: "FIRST" })).status, 201);
});

test("active enrollment options retain JSS and TC classes but exclude historical SS classes", async () => {
  const response = await call("/api/admin/students/enrollment-options", "studentView");
  assert.equal(response.status, 200);
  const result = await response.json();
  assert.deepEqual(result.classes.map(row => row.name), ["JSS 1", "JSS 2", "JSS 3", "TC1", "TC2", "TC3"]);
  assert.deepEqual(db.class.filter(row => row.name.startsWith("SS")).map(row => row.name), ["SS1", "SS2", "SS3"], "historical class rows remain in storage");
  assert.deepEqual(result.departments.map(row => row.name), ["Building Department", "Computer Department"]);
});

test("TC1 First Term pending is the only allowed missing-department term", async () => {
  db.student.push({ id: "pending-only", studentId: "SJ-pending", firstName: "Pending", lastName: "Student", status: "ACTIVE" });
  assert.equal((await call("/api/admin/students/pending-only/enrollments", "studentManage", "POST", { classId: "tc1", sessionId: "y1", term: "THIRD" })).status, 400);
  assert.equal((await call("/api/admin/students/pending-only/enrollments", "studentManage", "POST", { classId: "c1", sessionId: "y1", departmentId: "d1" })).status, 400);
});

test("technical transfers preserve identity and carry the destination department across terms", async () => {
  db.student.push({ id: "transfer-tc", studentId: "SJ-transfer", firstName: "Transfer", lastName: "Student", status: "ACTIVE", userId: "account-transfer" });
  db.enrollment.push({ id: "transfer-source", studentId: "transfer-tc", classId: "tc2", sessionId: "y1", status: "ENROLLED" });
  for (const term of ["FIRST", "SECOND", "THIRD"]) db.studentDepartmentAssignment.push({ id: `transfer-${term}`, enrollmentId: "transfer-source", term, departmentId: "d1" });
  const response = await call("/api/admin/students/transfer-tc/enrollments/transfer", "studentManage", "POST", { enrollmentId: "transfer-source", classId: "tc3", sessionId: "y2", departmentId: "d2", reason: "Approved department transfer" });
  assert.equal(response.status, 201, await response.clone().text());
  const result = await response.json();
  assert.equal(result.current.studentId, "transfer-tc");
  assert.equal(db.student.find(row => row.id === "transfer-tc").studentId, "SJ-transfer");
  assert.equal(db.student.find(row => row.id === "transfer-tc").userId, "account-transfer");
  assert.equal(db.enrollment.find(row => row.id === "transfer-source").status, "WITHDRAWN");
  assert.deepEqual(db.studentDepartmentAssignment.filter(row => row.enrollmentId === result.current.id).map(row => [row.term, row.departmentId]), [["FIRST", "d2"], ["SECOND", "d2"], ["THIRD", "d2"]]);
});

test("session administration validates date ranges, permissions, current selection and history-safe deletion", async () => {
  assert.equal((await call("/api/admin/sessions", "none", "POST", { name: "Bad" })).status, 403);
  assert.equal((await call("/api/admin/sessions", "academicManage", "POST", { name: "Bad", startDate: "2026-01-01" })).status, 400);
  assert.equal((await call("/api/admin/sessions", "academicManage", "POST", { name: "Overlap", startDate: "2026-01-01", endDate: "2026-12-01" })).status, 409);
  const result = await call("/api/admin/sessions/y2/current", "academicManage", "PATCH", {});
  assert.equal(result.status, 200); assert.equal(db.session.filter(row => row.isCurrent).length, 1);
  db.enrollment.push({ id: "history", studentId: "s1", sessionId: "y1", classId: "c1", status: "COMPLETED" });
  assert.equal((await call("/api/admin/sessions/y1", "academicManage", "DELETE")).status, 409);
});

test("new academic sessions transactionally receive the 23 common TC1 First Term requirements", async () => {
  const existingStudent = structuredClone(db.student), existingEnrollment = structuredClone(db.enrollment), existingRecords = structuredClone(db.academicRecord);
  const response = await call("/api/admin/sessions", "academicManage", "POST", { name: "2027/2028", startDate: "2027-09-01", endDate: "2028-07-01" });
  assert.equal(response.status, 201, await response.clone().text());
  const session = await response.json();
  const requirements = db.classSubjectRequirement.filter(row => row.sessionId === session.id);
  assert.equal(requirements.length, 23);
  assert.ok(requirements.every(row => row.classId === "tc1" && row.term === "FIRST" && row.departmentId === null && row.scopeKey === "FIRST:COMMON"));
  assert.deepEqual(db.student, existingStudent);
  assert.deepEqual(db.enrollment, existingEnrollment);
  assert.deepEqual(db.academicRecord, existingRecords);
  assert.equal(db.studentSubjectRegistration, undefined);
  assert.equal(db.studentSubjectResult, undefined);
  assert.equal(db.resultCardPayment, undefined);
  assert.equal(db.user, undefined);
});

test("session creation rolls back when the compulsory TC1 catalogue is incomplete", async () => {
  db.subject.splice(db.subject.findIndex(row => row.name === "Mathematics"), 1);
  const beforeSessions = db.session.length, beforeRequirements = db.classSubjectRequirement.length;
  const response = await call("/api/admin/sessions", "academicManage", "POST", { name: "2028/2029", startDate: "2028-09-01", endDate: "2029-07-01" });
  assert.equal(response.status, 409);
  const payload = await response.json();
  assert.equal(payload.code, "TC1_CURRICULUM_INVALID");
  assert.match(payload.error, /Mathematics/);
  assert.equal(db.session.length, beforeSessions);
  assert.equal(db.classSubjectRequirement.length, beforeRequirements);
});
