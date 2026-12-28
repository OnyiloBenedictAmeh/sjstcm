import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { registerResultRoutes } from "../server/result-routes.js";
import ExcelJS from "exceljs";
import { TC1_FIRST_TERM_CATALOGUE_ALIASES, TC1_FIRST_TERM_SUBJECTS } from "../server/technical-curriculum.js";

const names = ["subject", "classSubjectRequirement", "tc1CurriculumSubjectAvailability", "class", "session", "staffProfile", "teachingAssignment", "teachingAssignmentAudit", "resultPeriod", "schoolSettingsVersion", "resultSubjectExemption", "resultSubmission", "enrollment", "studentSubjectResult", "resultReview", "classResultPublication", "student", "studentSubjectRegistration", "studentSubjectRegistrationAudit", "department", "marksheetImport"];
const db = Object.fromEntries(names.map(name => [name, []]));
let server, origin;

function equalValue(actual, expected) {
  if (expected && typeof expected === "object" && !(expected instanceof Date)) return false;
  return actual === expected;
}
function matches(row, where = {}, modelName = "") {
  return Object.entries(where).every(([key, expected]) => {
    if (["AND", "OR"].includes(key)) return Array.isArray(expected) && (key === "AND" ? expected.every(item => matches(row, item, modelName)) : expected.some(item => matches(row, item, modelName)));
    if (key === "resultPeriod" && modelName === "classResultPublication") {
      const period = db.resultPeriod.find(item => item.id === row.resultPeriodId);
      return Boolean(period && matches(period, expected, "resultPeriod"));
    }
    if (key === "resultPeriod" && modelName === "studentSubjectResult") {
      const period = db.resultPeriod.find(item => item.id === row.resultPeriodId);
      const some = expected.publications?.some;
      return Boolean(period && some && db.classResultPublication.some(item => item.resultPeriodId === period.id && matches(item, some, "classResultPublication")));
    }
    if (key === "subject" && modelName === "teachingAssignment") {
      const subject = db.subject.find(item => item.id === row.subjectId);
      return Boolean(subject && matches(subject, expected, "subject"));
    }
    if (expected && typeof expected === "object" && !Array.isArray(expected) && !(expected instanceof Date)) {
      if ("in" in expected) return expected.in.includes(row[key]);
      if ("not" in expected) return row[key] !== expected.not;
      return Object.entries(expected).every(([subkey, value]) => row[key]?.[subkey] === value);
    }
    return equalValue(row[key], expected);
  });
}
function normalizeWhere(where = {}) {
  const normalized = { ...where };
  for (const [key, value] of Object.entries(where)) {
    if (value && typeof value === "object" && !Array.isArray(value) && !(value instanceof Date) && !["in", "not"].some(part => part in value)) {
      Object.assign(normalized, value);
      delete normalized[key];
    }
  }
  return normalized;
}
function model(name) {
  const rows = () => db[name];
  return {
    findUnique: async ({ where }) => rows().find(row => matches(row, normalizeWhere(where), name)) || null,
    findFirst: async ({ where = {} } = {}) => rows().find(row => matches(row, where, name)) || null,
    findMany: async ({ where = {}, include = {}, select = {} } = {}) => rows().filter(row => matches(row, where, name)).map(row => {
      const copy = structuredClone(row);
      if (name === "classSubjectRequirement" && include.subject) copy.subject = structuredClone(db.subject.find(item => item.id === row.subjectId));
      if (name === "classSubjectRequirement" && include.exemptions) copy.exemptions = db.resultSubjectExemption.filter(item => item.requirementId === row.id && (!include.exemptions.where?.resultPeriodId || item.resultPeriodId === include.exemptions.where.resultPeriodId));
      if (name === "resultPeriod" && include.session) copy.session = structuredClone(db.session.find(item => item.id === row.sessionId));
      if (name === "enrollment" && include.student) copy.student = structuredClone(db.student.find(item => item.id === row.studentId));
      if (name === "enrollment" && (include.departmentAssignments || select.departmentAssignments)) { const relation = include.departmentAssignments || select.departmentAssignments; copy.departmentAssignments = structuredClone(db.enrollmentDepartmentAssignment?.filter(item => item.enrollmentId === row.id && item.term === relation.where?.term) || []); }
      if (name === "enrollment" && include.departmentAssignments) copy.departmentAssignments = db.enrollmentDepartmentAssignment?.filter(item => item.enrollmentId === row.id && item.term === include.departmentAssignments.where?.term).map(item => ({ ...structuredClone(item), department: structuredClone(db.department.find(department => department.id === item.departmentId)) })) || [];
      if (name === "studentSubjectRegistration" && include.subject) copy.subject = structuredClone(db.subject.find(item => item.id === row.subjectId));
      if (name === "studentSubjectResult") {
        if (include.subject) copy.subject = structuredClone(db.subject.find(item => item.id === row.subjectId));
        if (include.resultPeriod) {
          const period = db.resultPeriod.find(item => item.id === row.resultPeriodId);
          copy.resultPeriod = { ...structuredClone(period), session: structuredClone(db.session.find(item => item.id === period.sessionId)), publications: structuredClone(db.classResultPublication.filter(item => item.resultPeriodId === period.id)) };
        }
        if (include.enrollment) {
          const enrollment = db.enrollment.find(item => item.id === row.enrollmentId);
          copy.enrollment = { ...structuredClone(enrollment), class: structuredClone(db.class.find(item => item.id === enrollment.classId)) };
        }
      }
      return copy;
    }),
    create: async ({ data }) => {
      const row = { id: `${name}-${rows().length + 1}`, createdAt: new Date(), updatedAt: new Date(), ...(name === "subject" ? { isActive: true } : {}), ...(name === "classSubjectRequirement" ? { term: null, departmentId: null } : {}), ...(name === "studentSubjectRegistration" ? { status: "REGISTERED" } : {}), ...(name === "resultSubmission" ? { status: "DRAFT" } : {}), ...(name === "studentSubjectResult" ? { attendance: "PRESENT" } : {}), ...structuredClone(data) };
      if (name === "resultPeriod" && rows().some(item => item.sessionId === row.sessionId && item.term === row.term)) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "classSubjectRequirement" && rows().some(item => item.classId === row.classId && item.sessionId === row.sessionId && item.subjectId === row.subjectId && (item.scopeKey || "LEGACY") === (row.scopeKey || "LEGACY"))) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "teachingAssignment" && rows().some(item => item.staffProfileId === row.staffProfileId && item.classId === row.classId && item.subjectId === row.subjectId && item.sessionId === row.sessionId)) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "teachingAssignment" && row.isPrimary && rows().some(item => item.isPrimary && item.classId === row.classId && item.subjectId === row.subjectId && item.sessionId === row.sessionId)) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "resultSubmission" && rows().some(item => item.resultPeriodId === row.resultPeriodId && item.classId === row.classId && item.subjectId === row.subjectId && item.teachingAssignmentId === row.teachingAssignmentId)) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "studentSubjectResult" && rows().some(item => item.resultPeriodId === row.resultPeriodId && item.studentId === row.studentId && item.subjectId === row.subjectId)) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "marksheetImport" && rows().some(item => item.fileHash === row.fileHash)) throw Object.assign(new Error(), { code: "P2002" });
      if (name === "classResultPublication" && rows().some(item => item.resultPeriodId === row.resultPeriodId && item.classId === row.classId)) throw Object.assign(new Error(), { code: "P2002" });
      rows().push(row);
      return structuredClone(row);
    },
    update: async ({ where, data }) => {
      const row = rows().find(item => matches(item, normalizeWhere(where), name));
      if (!row) throw Object.assign(new Error(), { code: "P2025" });
      Object.assign(row, structuredClone(data), { updatedAt: new Date() });
      return structuredClone(row);
    },
    updateMany: async ({ where, data }) => {
      const selected = rows().filter(row => matches(row, where, name));
      selected.forEach(row => Object.assign(row, structuredClone(data)));
      return { count: selected.length };
    },
    upsert: async ({ where, create, update }) => {
      const row = rows().find(item => matches(item, normalizeWhere(where), name));
      if (row) { Object.assign(row, structuredClone(update)); return structuredClone(row); }
      return model(name).create({ data: create });
    },
    deleteMany: async ({ where }) => {
      const before = rows().length;
      db[name] = rows().filter(row => !matches(row, where, name));
      return { count: before - db[name].length };
    }
  };
}
const prisma = Object.fromEntries(names.map(name => [name, model(name)]));
prisma.$transaction = async callback => {
  const snapshot = Object.fromEntries(names.map(name => [name, structuredClone(db[name])]));
  try { return await callback(prisma); }
  catch (error) { for (const name of names) db[name] = snapshot[name]; throw error; }
};

const users = {
  admin: { role: "ADMIN", permissions: [] },
  teacher: { role: "STAFF", permissions: ["RESULTS_ENTRY"] },
  helper: { role: "STAFF", permissions: [] },
  reviewer: { role: "STAFF", permissions: ["RESULTS_REVIEW"] },
  studentUser: { role: "STUDENT", permissions: [] },
  denied: { role: "STAFF", permissions: [] }
};
const auth = (req, res, next) => {
  const user = users[req.get("x-user")];
  if (!user) return res.status(401).json({ error: "Authentication required" });
  req.user = { sub: req.get("x-user"), role: user.role };
  next();
};
const allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Forbidden" });
const requirePermission = (...required) => (req, res, next) => req.user.role === "ADMIN" || required.every(key => users[req.user.sub].permissions.includes(key)) ? next() : res.status(403).json({ error: "FORBIDDEN" });

before(async () => {
  process.env.JWT_SECRET = "test-only-marksheet-signing-secret-with-sufficient-entropy";
  const app = express();
  app.use(express.json());
  registerResultRoutes(app, prisma, auth, allow, requirePermission);
  server = createServer(app);
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  for (const rows of Object.values(db)) rows.splice(0);
  users.teacher.permissions = ["RESULTS_ENTRY"];
  users.helper.permissions = [];
  db.class.push({ id: "class1", name: "JSS 1" });
  db.session.push({ id: "session1", name: "2026/2027" });
  db.staffProfile.push({ id: "staff1", userId: "teacher", fullName: "Teacher One", employmentStatus: "CURRENT" }, { id: "staff2", userId: "helper", fullName: "Teacher Two", employmentStatus: "CURRENT" });
  db.student.push({ id: "student1", userId: "studentUser", studentId: "SJ-001", firstName: "Ada", middleName: null, lastName: "One" }, { id: "student2", studentId: "SJ-002", firstName: "Bola", middleName: "M", lastName: "Two" });
  db.enrollment.push({ id: "enroll1", studentId: "student1", classId: "class1", sessionId: "session1", status: "ENROLLED" }, { id: "enroll2", studentId: "student2", classId: "class1", sessionId: "session1", status: "ENROLLED" });
});

const call = (path, user, method = "GET", body) => fetch(origin + path, { method, headers: { ...(user ? { "x-user": user } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });
const json = response => response.json();
async function createSubject(name) { const response = await call("/api/admin/results/subjects", "admin", "POST", { name }); assert.equal(response.status, 201); return json(response); }
async function requireSubjects(subjectIds) { return call("/api/admin/results/classes/class1/subjects", "admin", "PUT", { sessionId: "session1", subjectIds }); }
async function assign(staffProfileId, subjectId, isPrimary) { const response = await call("/api/admin/results/assignments", "admin", "POST", { staffProfileId, classId: "class1", subjectId, sessionId: "session1", isPrimary }); assert.equal(response.status, 201); return json(response); }
async function createPeriod() { const response = await call("/api/admin/results/periods", "admin", "POST", { sessionId: "session1", term: "FIRST" }); assert.equal(response.status, 201); return json(response); }
async function submitAndApprove(assignment, period, { attendance = "PRESENT" } = {}) {
  const draft = await call(`/api/teacher/results/assignments/${assignment.id}/periods/${period.id}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", attendance, caScore: attendance === "PRESENT" ? 38 : null, examScore: attendance === "PRESENT" ? 59 : null }, { enrollmentId: "enroll2", attendance: "ABSENT" }] });
  assert.equal(draft.status, 200);
  const submitted = await call(`/api/teacher/results/assignments/${assignment.id}/periods/${period.id}/submit`, "teacher", "POST");
  assert.equal(submitted.status, 200);
  const body = await json(submitted);
  const approved = await call(`/api/admin/results/submissions/${body.id}/review`, "reviewer", "POST", { action: "APPROVED" });
  assert.equal(approved.status, 200);
  return body;
}

test("result configuration requires Admin authorization and stores class/session subjects", async () => {
  assert.equal((await call("/api/admin/results/subjects", null)).status, 401);
  assert.equal((await call("/api/admin/results/subjects", "teacher")).status, 403);
  const subject = await createSubject("Mathematics");
  assert.equal((await requireSubjects([subject.id])).status, 200);
  assert.equal(db.classSubjectRequirement.length, 1);
  assert.equal((await call("/api/admin/results/periods", "admin", "POST", { sessionId: "session1", term: "FOURTH" })).status, 400);
});

test("Department Pending TC1 students can be registered for each compulsory First Term subject exactly once", async () => {
  db.class[0].name = "TC1";
  const subjects = [];
  for (const name of TC1_FIRST_TERM_SUBJECTS) subjects.push(await createSubject(TC1_FIRST_TERM_CATALOGUE_ALIASES[name] || name));
  await createPeriod();
  const preset = await call("/api/admin/results/classes/class1/curriculum/tc1-first-term", "admin", "POST", { sessionId: "session1" });
  assert.equal(preset.status, 200, await preset.clone().text());
  assert.equal(db.classSubjectRequirement.length, 23);
  assert.ok(db.classSubjectRequirement.every(row => row.term === "FIRST" && row.departmentId == null));
  assert.equal((await call("/api/admin/results/classes/class1/curriculum/tc1-first-term", "teacher", "POST", { sessionId: "session1" })).status, 403);
  const first = await call("/api/admin/results/classes/class1/registrations/required", "admin", "POST", { sessionId: "session1", term: "FIRST" });
  assert.equal(first.status, 200, await first.clone().text());
  assert.equal((await first.json()).departmentPendingStudents, 2);
  assert.equal(db.studentSubjectRegistration.length, 46, "both students get each of the 23 subjects despite having no department");
  const departmentSubject = await createSubject("Electrical Practice");
  db.classSubjectRequirement.push({ id: "electrical-extra", classId: "class1", sessionId: "session1", term: "FIRST", subjectId: departmentSubject.id, departmentId: "electrical", scopeKey: "TC1_FIRST_ELECTRICAL" });
  db.enrollmentDepartmentAssignment = [{ enrollmentId: "enroll1", term: "FIRST", departmentId: "electrical" }, { enrollmentId: "enroll2", term: "FIRST", departmentId: "electrical" }];
  const afterDepartmentAssignment = await call("/api/admin/results/classes/class1/registrations/required", "admin", "POST", { sessionId: "session1", term: "FIRST" });
  assert.equal(afterDepartmentAssignment.status, 200);
  assert.equal(db.studentSubjectRegistration.length, 48, "department-specific subjects are added without replacing the original 23");
  assert.equal(db.studentSubjectRegistration.filter(row => row.subjectId !== departmentSubject.id).length, 46);
  const second = await call("/api/admin/results/classes/class1/registrations/required", "admin", "POST", { sessionId: "session1", term: "FIRST" });
  assert.equal(second.status, 200);
  assert.equal(db.studentSubjectRegistration.length, 48, "repeat requests do not duplicate registrations");
  assert.equal(db.studentSubjectRegistrationAudit.length, 48);
  assert.equal(db.studentSubjectRegistration.every(row => row.status === "REGISTERED"), true);
});

test("TC2 and TC3 scoresheets only roster and accept enrollments registered for the assigned subject", async () => {
  db.class[0].name = "TC2";
  db.enrollmentDepartmentAssignment = [
    { enrollmentId: "enroll1", term: "FIRST", departmentId: "building" },
    { enrollmentId: "enroll2", term: "FIRST", departmentId: "computer" }
  ];
  const buildingSubject = await createSubject("Technical Building Subject");
  const computerSubject = await createSubject("Technical Computer Subject");
  const assignment = await assign("staff1", buildingSubject.id);
  const period = await createPeriod();
  db.studentSubjectRegistration.push({ id: "building-registration", enrollmentId: "enroll1", studentId: "student1", classId: "class1", sessionId: "session1", term: "FIRST", subjectId: buildingSubject.id, departmentId: "building", status: "REGISTERED" });
  db.studentSubjectRegistration.push({ id: "computer-registration", enrollmentId: "enroll2", studentId: "student2", classId: "class1", sessionId: "session1", term: "FIRST", subjectId: computerSubject.id, departmentId: "computer", status: "REGISTERED" });
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  for (const className of ["TC2", "TC3"]) {
    db.class[0].name = className;
    const roster = await json(await call(`${path}/roster`, "teacher"));
    assert.deepEqual(roster.roster.map(row => row.enrollmentId), ["enroll1"], `${className} roster must stay within the registered department`);
    const blocked = await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll2", ca1Score: 8, ca2Score: 8, ca3Score: 8, ca4Score: 8, examScore: 50 }] });
    assert.equal(blocked.status, 403, className);
  }
});

test("validated server drafts recover their entered scores when the authorized roster is reopened", async () => {
  const subject = await createSubject("Draft Recovery Subject");
  const assignment = await assign("staff1", subject.id);
  const period = await createPeriod();
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  const saved = await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", ca1Score: 8, ca2Score: 7, ca3Score: 9, ca4Score: 6, examScore: 52 }] });
  assert.equal(saved.status, 200);
  const reopened = await json(await call(`${path}/roster`, "teacher"));
  assert.deepEqual([reopened.roster[0].result.ca1Score, reopened.roster[0].result.ca2Score, reopened.roster[0].result.ca3Score, reopened.roster[0].result.ca4Score, reopened.roster[0].result.examScore], [8, 7, 9, 6, 52]);
  assert.equal(reopened.submission.status, "DRAFT");
});

test("stale score drafts are rejected instead of overwriting a newer saved score", async () => {
  const subject = await createSubject("Concurrent Draft Subject");
  const assignment = await assign("staff1", subject.id);
  const period = await createPeriod();
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  assert.equal((await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 20, examScore: 40 }] })).status, 200);
  const roster = await json(await call(`${path}/roster`, "teacher"));
  const baseline = new Date(roster.roster[0].result.updatedAt).toISOString();
  db.studentSubjectResult[0].caScore = 31;
  db.studentSubjectResult[0].updatedAt = new Date(Date.parse(baseline) + 1000);
  const stale = await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", expectedResultPresent: true, expectedResultUpdatedAt: baseline, caScore: 22, examScore: 42 }] });
  assert.equal(stale.status, 409);
  assert.equal(db.studentSubjectResult[0].caScore, 31);
});

test("only primary assigned teachers can enter results and primary changes are audited", async () => {
  const math = await createSubject("Mathematics");
  const primary = await assign("staff1", math.id);
  const helper = await assign("staff2", math.id, false);
  const period = await createPeriod();
  assert.equal((await call(`/api/teacher/results/assignments/${helper.id}/periods/${period.id}/roster`, "helper")).status, 403);
  assert.equal((await call(`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/roster`, "denied")).status, 403);
  assert.equal((await call(`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 12 }] })).status, 200);
  const change = await call(`/api/admin/results/assignments/${helper.id}/primary`, "admin", "PATCH", { reason: "Staff rotation" });
  assert.equal(change.status, 200);
  assert.equal(db.teachingAssignment.find(row => row.id === primary.id).isPrimary, false);
  assert.equal(db.teachingAssignment.find(row => row.id === helper.id).isPrimary, true);
  assert.equal((await call(`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/roster`, "teacher")).status, 403);
  users.helper.permissions = ["RESULTS_ENTRY"];
  assert.equal((await call(`/api/teacher/results/assignments/${helper.id}/periods/${period.id}/draft`, "helper", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 13 }] })).status, 200);
  assert.equal(db.studentSubjectResult.length, 1, "a primary-teacher handoff must keep one student/subject result");
  const audit = await call(`/api/admin/results/assignments/${helper.id}/audit`, "admin");
  assert.equal(audit.status, 200);
  assert.equal(db.teachingAssignmentAudit.find(row => row.action === "PRIMARY_CHANGED").reason, "Staff rotation");
  const science = await createSubject("Science");
  db.teachingAssignment.push({ id: "legacy-assignment", staffProfileId: "staff1", classId: "class1", subjectId: science.id, sessionId: "session1", isPrimary: false });
  assert.equal((await call("/api/admin/results/assignments/legacy-assignment/primary", "admin", "PATCH", { reason: "Initial primary designation" })).status, 200);
  assert.equal(db.teachingAssignment.find(row => row.id === "legacy-assignment").isPrimary, true);
});

test("teacher result endpoints require current authorized primary staff", async () => {
  const math = await createSubject("Mathematics");
  await requireSubjects([math.id]);
  const primary = await assign("staff1", math.id);
  const secondary = await assign("staff2", math.id, false);
  const period = await createPeriod();
  const routes = [
    ["/api/teacher/results/assignments", "GET"],
    ["/api/teacher/results/periods", "GET"],
    [`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/roster`, "GET"],
    [`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/draft`, "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 12, examScore: 20 }, { enrollmentId: "enroll2", attendance: "ABSENT" }] }],
    [`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/submit`, "POST"]
  ];
  for (const [path, method, body] of routes) {
    assert.equal((await call(path, null, method, body)).status, 401, `${method} ${path} requires authentication`);
    assert.equal((await call(path, "studentUser", method, body)).status, 403, `${method} ${path} requires STAFF role`);
  }

  assert.equal((await call("/api/teacher/results/assignments", "teacher")).status, 200);
  assert.equal((await call("/api/teacher/results/periods", "teacher")).status, 200);
  assert.equal((await call(routes[2][0], "teacher")).status, 200);
  assert.equal((await call(routes[3][0], "teacher", "PUT", routes[3][2])).status, 200);
  assert.equal((await call(routes[4][0], "teacher", "POST")).status, 200);

  users.teacher.permissions = [];
  for (const [path, method, body] of routes) {
    assert.equal((await call(path, "teacher", method, body)).status, 403, `${method} ${path} requires RESULTS_ENTRY`);
  }

  users.teacher.permissions = ["RESULTS_ENTRY"];
  db.staffProfile.find(profile => profile.userId === "teacher").employmentStatus = "FORMER";
  for (const [path, method, body] of routes) {
    assert.equal((await call(path, "teacher", method, body)).status, 403, `${method} ${path} requires current employment`);
  }

  users.helper.permissions = ["RESULTS_ENTRY"];
  const nonPrimaryRoutes = [
    [`/api/teacher/results/assignments/${secondary.id}/periods/${period.id}/roster`, "GET"],
    [`/api/teacher/results/assignments/${secondary.id}/periods/${period.id}/draft`, "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 12 }] }, "helper"],
    [`/api/teacher/results/assignments/${secondary.id}/periods/${period.id}/submit`, "POST", undefined, "helper"]
  ];
  for (const [path, method, body, user = "helper"] of nonPrimaryRoutes) {
    assert.equal((await call(path, user, method, body)).status, 403, `${method} ${path} requires the primary teaching assignment`);
  }
});

test("Admin can enter results for a current primary teaching assignment", async () => {
  const math = await createSubject("Mathematics");
  const primary = await assign("staff1", math.id);
  const supporting = await assign("staff2", math.id, false);
  const period = await createPeriod();
  db.staffProfile.find(profile => profile.id === "staff1").employmentStatus = "FORMER";

  const assignments = await call("/api/teacher/results/assignments", "admin");
  assert.equal(assignments.status, 200);
  assert.deepEqual((await json(assignments)).map(row => row.id), [primary.id]);

  const periods = await call("/api/teacher/results/periods", "admin");
  assert.equal(periods.status, 200);
  assert.deepEqual((await json(periods))[0].assignmentIds, [primary.id]);
  assert.equal((await call(`/api/teacher/results/assignments/${supporting.id}/periods/${period.id}/roster`, "admin")).status, 200);

  const roster = await call(`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/roster`, "admin");
  assert.equal(roster.status, 200);
  const draft = await call(`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/draft`, "admin", "PUT", { entries: [
    { enrollmentId: "enroll1", ca1Score: 8, ca2Score: 9, ca3Score: 10, ca4Score: 9, examScore: 55 },
    { enrollmentId: "enroll2", attendance: "ABSENT" }
  ] });
  assert.equal(draft.status, 200);
  assert.equal(db.studentSubjectResult.find(row => row.enrollmentId === "enroll1").totalScore, 91);
  const submitted = await call(`/api/teacher/results/assignments/${primary.id}/periods/${period.id}/submit`, "admin", "POST");
  assert.equal(submitted.status, 200);
  assert.equal(db.resultSubmission[0].status, "SUBMITTED");
});

test("result-entry teachers can list only periods for their current primary active assignments", async () => {
  const math = await createSubject("Mathematics");
  const science = await createSubject("Science");
  const inactive = await createSubject("Archived",);
  db.subject.find(row => row.id === inactive.id).isActive = false;
  const primary = await assign("staff1", math.id);
  await assign("staff2", science.id);
  await assign("staff1", science.id, false);
  db.class.push({ id: "class2", name: "JSS 2" });
  db.session.push({ id: "session2", name: "2027/2028" });
  db.teachingAssignment.push({ id: "inactive-assignment", staffProfileId: "staff1", classId: "class1", subjectId: inactive.id, sessionId: "session1", isPrimary: true });
  db.teachingAssignment.push({ id: "other-teacher-assignment", staffProfileId: "staff2", classId: "class2", subjectId: math.id, sessionId: "session2", isPrimary: true });
  const ownPeriod = await createPeriod();
  const unrelated = await prisma.resultPeriod.create({ data: { sessionId: "session2", term: "SECOND" } });
  const closed = await prisma.resultPeriod.create({ data: { sessionId: "session1", term: "SECOND" } });
  db.classResultPublication.push({ id: "publication1", resultPeriodId: closed.id, classId: "class1" });

  const periodsResponse = await call("/api/teacher/results/periods", "teacher");
  assert.equal(periodsResponse.status, 200);
  const periods = await json(periodsResponse);
  assert.deepEqual(periods.map(period => period.id), [ownPeriod.id, closed.id]);
  assert.deepEqual(periods[0].assignmentIds, [primary.id]);
  assert.deepEqual(periods[0].closedAssignmentIds, []);
  assert.deepEqual(periods[1].closedAssignmentIds, [primary.id]);
  assert.equal(periods.some(period => period.id === unrelated.id), false);
  assert.equal("classId" in periods[0], false);

  assert.equal((await call("/api/teacher/results/periods", "helper")).status, 403, "a staff user without RESULTS_ENTRY cannot list periods");
  assert.equal((await call("/api/admin/results/submissions", "teacher")).status, 403, "result entry does not grant review access");
  assert.equal((await call(`/api/admin/results/periods/${ownPeriod.id}/classes/class1/publish`, "teacher", "POST", {})).status, 403, "result entry does not grant publication access");
});

test("score limits, enrollment scope, duplicate entries, and server totals are enforced", async () => {
  const math = await createSubject("Mathematics");
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  const draftUrl = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}/draft`;
  assert.equal((await call(draftUrl, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 41 }] })).status, 400);
  assert.equal((await call(draftUrl, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1" }, { enrollmentId: "enroll1" }] })).status, 400);
  assert.equal((await call(draftUrl, "teacher", "PUT", { entries: [{ enrollmentId: "not-enrolled", caScore: 4 }] })).status, 403);
  assert.equal((await call(draftUrl, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 0, examScore: 61 }] })).status, 400);
  const saved = await call(draftUrl, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 40, examScore: 60 }, { enrollmentId: "enroll2", attendance: "ABSENT" }] });
  assert.equal(saved.status, 200, JSON.stringify(await saved.clone().json()));
  assert.equal(db.studentSubjectResult[0].totalScore, 100);
  assert.equal(db.studentSubjectResult[1].attendance, "ABSENT");
  assert.equal(db.studentSubjectResult[1].totalScore, null);
});

test("four CA components are bounded and the server derives subtotal, total and grade", async () => {
  const math = await createSubject("Mathematics");
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  const draftUrl = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}/draft`;
  assert.equal((await call(draftUrl, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", ca1Score: 11, ca2Score: 0, ca3Score: 0, ca4Score: 0, examScore: 60 }] })).status, 400);
  const saved = await call(draftUrl, "teacher", "PUT", { entries: [
    { enrollmentId: "enroll1", ca1Score: 10, ca2Score: 10, ca3Score: 10, ca4Score: 10, examScore: 60, totalScore: 1 },
    { enrollmentId: "enroll2", ca1Score: 0, ca2Score: 0, ca3Score: 0, ca4Score: 0, examScore: 39 }
  ] });
  assert.equal(saved.status, 200);
  assert.equal(db.studentSubjectResult[0].caScore, 40);
  assert.equal(db.studentSubjectResult[0].totalScore, 100, "client total is ignored");
  assert.equal(db.studentSubjectResult[0].grade, "A");
  assert.equal(db.studentSubjectResult[1].caScore, 0);
  assert.equal(db.studentSubjectResult[1].totalScore, 39);
  assert.equal(db.studentSubjectResult[1].grade, "F");
});

test("versioned assessment settings control new-period score limits and grade boundaries", async () => {
  const math = await createSubject("Mathematics"), assignment = await assign("staff1", math.id), period = await createPeriod();
  period.settingsVersionId = "settings-v2";
  db.resultPeriod.find(row => row.id === period.id).settingsVersionId = "settings-v2";
  db.schoolSettingsVersion.push({ id: "settings-v2", config: { assessment: { caMaxima: [5,5,5,5], examinationMaximum: 40, totalMaximum: 60, gradeBoundaries: [{grade:"A",minimum:50},{grade:"B",minimum:30},{grade:"F",minimum:0}] } } });
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  const roster = await json(await call(`${path}/roster`, "teacher"));
  assert.deepEqual(roster.assessmentPolicy.caMaxima, [5,5,5,5]);
  assert.equal((await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId:"enroll1",ca1Score:6,ca2Score:0,ca3Score:0,ca4Score:0,examScore:40 }] })).status, 400);
  const saved = await call(`${path}/draft`, "teacher", "PUT", { entries: [
    { enrollmentId:"enroll1",ca1Score:5,ca2Score:5,ca3Score:5,ca4Score:5,examScore:40 },
    { enrollmentId:"enroll2",attendance:"ABSENT" }
  ] });
  assert.equal(saved.status, 200);
  assert.equal(db.studentSubjectResult[0].totalScore, 60);
  assert.equal(db.studentSubjectResult[0].grade, "A");
});

test("component drafts cannot submit while incomplete and absent students stay unranked", async () => {
  const math = await createSubject("Mathematics");
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  await call(`${path}/draft`, "teacher", "PUT", { entries: [
    { enrollmentId: "enroll1", ca1Score: 10, ca2Score: 10, ca3Score: 10, ca4Score: null, examScore: 60 },
    { enrollmentId: "enroll2", attendance: "ABSENT" }
  ] });
  assert.equal(db.studentSubjectResult[0].totalScore, null);
  assert.equal((await call(`${path}/submit`, "teacher", "POST")).status, 409);
  const complete = await call(`${path}/draft`, "teacher", "PUT", { entries: [
    { enrollmentId: "enroll1", ca1Score: 10, ca2Score: 10, ca3Score: 10, ca4Score: 10, examScore: 60 },
    { enrollmentId: "enroll2", attendance: "ABSENT" }
  ] });
  assert.equal(complete.status, 200);
  assert.equal(db.studentSubjectResult[1].ca1Score, null);
  assert.equal(db.studentSubjectResult[1].caScore, null);
});

test("approved complete results receive competition positions and tied scores share rank", async () => {
  const math = await createSubject("Mathematics");
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  db.enrollment.push(
    { id: "enroll3", studentId: "student3", classId: "class1", sessionId: "session1", status: "ENROLLED" },
    { id: "enroll4", studentId: "student4", classId: "class1", sessionId: "session1", status: "ENROLLED" }
  );
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  const entry = (enrollmentId, total) => {
    let ca = Math.max(0, total - 60);
    const components = [0, 0, 0, 0].map(() => { const value = Math.min(ca, 10); ca -= value; return value; });
    return { enrollmentId, ca1Score: components[0], ca2Score: components[1], ca3Score: components[2], ca4Score: components[3], examScore: total - Math.max(0, total - 60) };
  };
  await call(`${path}/draft`, "teacher", "PUT", { entries: [entry("enroll1", 90), entry("enroll2", 90), entry("enroll3", 75), { enrollmentId: "enroll4", attendance: "ABSENT" }] });
  const submitted = await call(`${path}/submit`, "teacher", "POST");
  assert.equal(submitted.status, 200);
  const submission = await json(submitted);
  const approved = await call(`/api/admin/results/submissions/${submission.id}/review`, "reviewer", "POST", { action: "APPROVED" });
  assert.equal(approved.status, 200);
  assert.deepEqual(db.studentSubjectResult.map(row => row.position ?? null), [1, 1, 3, null]);
});

test("grade boundaries are assigned from server totals and aggregate-only legacy results stay component-free", async () => {
  const math = await createSubject("Mathematics");
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  period.settingsVersionId = "handbook-v1";
  db.resultPeriod.find(row => row.id === period.id).settingsVersionId = "handbook-v1";
  db.schoolSettingsVersion.push({ id: "handbook-v1", config: { assessment: { caMaxima: [10,10,10,10], examinationMaximum: 60, totalMaximum: 100, gradeBoundaries: [{grade:"A",minimum:75},{grade:"B",minimum:65},{grade:"C",minimum:55},{grade:"D",minimum:45},{grade:"E",minimum:40},{grade:"F",minimum:0}] } } });
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}/draft`;
  for (const [score, grade] of [[75,"A"],[74,"B"],[65,"B"],[64,"C"],[55,"C"],[54,"D"],[45,"D"],[44,"E"],[40,"E"],[39,"F"]]) {
    let ca = Math.min(score, 40);
    const components = [0, 0, 0, 0].map(() => { const value = Math.min(ca, 10); ca -= value; return value; });
    const response = await call(path, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", ca1Score: components[0], ca2Score: components[1], ca3Score: components[2], ca4Score: components[3], examScore: score - Math.min(score, 40) }] });
    assert.equal(response.status, 200);
    const result = db.studentSubjectResult.find(row => row.enrollmentId === "enroll1");
    assert.equal(result.grade, grade, `grade boundary for ${score}`);
  }
  db.resultPeriod.find(row => row.id === period.id).settingsVersionId = null;
  await call(path, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 24, examScore: 50 }] });
  const legacy = db.studentSubjectResult.find(row => row.enrollmentId === "enroll1");
  assert.equal(legacy.caScore, 24);
  assert.deepEqual([legacy.ca1Score, legacy.ca2Score, legacy.ca3Score, legacy.ca4Score], [null, null, null, null]);
  assert.equal(legacy.totalScore, 74);
  assert.equal(legacy.grade, "A");
  await call(path, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", ca1Score: 5, ca2Score: null, ca3Score: null, ca4Score: null, examScore: 50 }] });
  assert.equal(legacy.caScore, 24, "the old aggregate remains until all four replacement components are entered");
  assert.deepEqual([legacy.ca1Score, legacy.ca2Score, legacy.ca3Score, legacy.ca4Score], [5, null, null, null]);
  await call(path, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", ca1Score: 5, ca2Score: 6, ca3Score: null, ca4Score: null, examScore: 50 }] });
  assert.equal(legacy.caScore, 24, "the old aggregate remains while replacement components are still partial");
  await call(path, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", ca1Score: 5, ca2Score: 6, ca3Score: 7, ca4Score: 8, examScore: 50 }] });
  assert.equal(legacy.caScore, 26, "the aggregate switches to the component subtotal when all components are entered");
});

test("draft submission requires full roster, review transitions record actor and reason", async () => {
  const math = await createSubject("Mathematics");
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  const path = `/api/teacher/results/assignments/${assignment.id}/periods/${period.id}`;
  await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 20, examScore: 30 }] });
  assert.equal((await call(`${path}/submit`, "teacher", "POST")).status, 409);
  await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll2", attendance: "ABSENT" }] });
  const submitted = await call(`${path}/submit`, "teacher", "POST");
  assert.equal(submitted.status, 200, JSON.stringify(await submitted.clone().json()));
  const submission = await json(submitted);
  assert.equal((await call(`/api/admin/results/submissions/${submission.id}/review`, "denied", "POST", { action: "APPROVED" })).status, 403);
  assert.equal((await call(`/api/admin/results/submissions/${submission.id}/review`, "reviewer", "POST", { action: "RETURNED" })).status, 400);
  assert.equal((await call(`/api/admin/results/submissions/${submission.id}/review`, "reviewer", "POST", { action: "RETURNED", reason: "Correct the CA score." })).status, 200);
  assert.equal((await call(`${path}/draft`, "teacher", "PUT", { entries: [{ enrollmentId: "enroll1", caScore: 21, examScore: 30 }] })).status, 200);
  const resubmitted = await call(`${path}/submit`, "teacher", "POST");
  assert.equal(resubmitted.status, 200);
  assert.equal((await call(`/api/admin/results/submissions/${submission.id}/review`, "reviewer", "POST", { action: "APPROVED" })).status, 200);
  assert.deepEqual(db.resultReview.map(row => row.action), ["SUBMITTED", "RETURNED", "SUBMITTED", "APPROVED"]);
  assert.equal(db.resultReview[1].actorId, "reviewer");
  assert.equal(db.resultReview[1].reason, "Correct the CA score.");
  assert.equal((await call(`/api/admin/results/submissions/${submission.id}/review`, "reviewer", "POST", { action: "RETURNED", reason: "Too late" })).status, 409);
  const english = await createSubject("English");
  const secondAssignment = await assign("staff2", english.id);
  const incomplete = await prisma.resultSubmission.create({ data: { resultPeriodId: submission.resultPeriodId, sessionId: "session1", classId: "class1", subjectId: english.id, teachingAssignmentId: secondAssignment.id, status: "SUBMITTED" } });
  assert.equal((await call(`/api/admin/results/submissions/${incomplete.id}/review`, "reviewer", "POST", { action: "APPROVED" })).status, 409);
});

test("publication requires every required subject approved or an authorized reasoned exemption", async () => {
  const math = await createSubject("Mathematics"), english = await createSubject("English");
  const period = await createPeriod();
  assert.equal((await call(`/api/admin/results/periods/${period.id}/classes/class1/publish`, "admin", "POST", {})).status, 409);
  assert.equal((await requireSubjects([math.id, english.id])).status, 200);
  const mathAssignment = await assign("staff1", math.id);
  await assign("staff2", english.id);
  await submitAndApprove(mathAssignment, period);
  const publishPath = `/api/admin/results/periods/${period.id}/classes/class1/publish`;
  const incomplete = await call(publishPath, "admin", "POST", {});
  assert.equal(incomplete.status, 409);
  assert.deepEqual((await json(incomplete)).missingSubjectIds, [english.id]);
  const englishRequirement = db.classSubjectRequirement.find(row => row.subjectId === english.id);
  const exemptionPath = `/api/admin/results/periods/${period.id}/exemptions`;
  assert.equal((await call(exemptionPath, "admin", "POST", { requirementId: englishRequirement.id })).status, 400);
  assert.equal((await call(exemptionPath, "reviewer", "POST", { requirementId: englishRequirement.id, reason: "Authorized absence" })).status, 403);
  assert.equal((await call(exemptionPath, "admin", "POST", { requirementId: englishRequirement.id, reason: "Subject delivery cancelled" })).status, 201);
  const published = await call(publishPath, "admin", "POST", {});
  assert.equal(published.status, 201);
  assert.equal(db.classResultPublication.length, 1);
  assert.equal((await call(publishPath, "admin", "POST", {})).status, 409);
  assert.equal((await call(`/api/admin/results/periods/${period.id}/classes/class1/broadsheet`, "reviewer")).status, 200);
});

test("publication rechecks completeness when the class roster changes after approval", async () => {
  const math = await createSubject("Mathematics");
  await requireSubjects([math.id]);
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  const submission = await submitAndApprove(assignment, period);
  db.enrollment.push({ id: "enroll-late", studentId: "student-late", classId: "class1", sessionId: "session1", status: "ENROLLED" });

  const publishPath = `/api/admin/results/periods/${period.id}/classes/class1/publish`;
  const blocked = await call(publishPath, "admin", "POST", {});
  assert.equal(blocked.status, 409);
  assert.deepEqual((await json(blocked)).missingSubjectIds, [math.id]);

  db.studentSubjectResult.push({ id: "late-result", resultPeriodId: period.id, studentId: "student-late", enrollmentId: "enroll-late", classId: "class1", sessionId: "session1", subjectId: math.id, submissionId: submission.id, attendance: "PRESENT", caScore: 38, examScore: 59, totalScore: 97 });
  assert.equal((await call(publishPath, "admin", "POST", {})).status, 201);
});

test("student result retrieval is identity-scoped and returns only class-published results", async () => {
  const math = await createSubject("Mathematics");
  await requireSubjects([math.id]);
  const assignment = await assign("staff1", math.id);
  const period = await createPeriod();
  await submitAndApprove(assignment, period);
  assert.equal((await call("/api/student/results", "teacher")).status, 403);
  assert.equal((await call("/api/student/results", "studentUser")).status, 200);
  assert.equal((await json(await call("/api/student/results", "studentUser"))).length, 0);
  assert.equal((await call(`/api/admin/results/periods/${period.id}/classes/class1/publish`, "admin", "POST", {})).status, 201);
  const visible = await call("/api/student/results", "studentUser");
  assert.equal(visible.status, 200);
  const results = await json(visible);
  assert.equal(results.length, 1);
  assert.equal("studentId" in results[0], false);
  assert.equal(results[0].sessionId, "session1");
  assert.equal(results[0].term, "FIRST");
  assert.equal(results[0].totalScore, 97);
  const filtered = await call("/api/student/results?sessionId=session2&term=SECOND", "studentUser");
  assert.deepEqual(await json(filtered), []);
  const suppliedIdentity = await call("/api/student/results?studentId=student2", "studentUser");
  assert.equal(suppliedIdentity.status, 200, "browser-supplied student IDs do not change the authenticated identity scope");
  assert.equal((await json(suppliedIdentity))[0].totalScore, 97);
  assert.equal((await call("/api/student/results?term=FOURTH", "studentUser")).status, 400);
});

async function addRegistration(enrollmentId, subjectId) {
  db.studentSubjectRegistration.push({ id: `registration-${enrollmentId}-${subjectId}`, enrollmentId, studentId: db.enrollment.find(row => row.id === enrollmentId).studentId, classId: "class1", sessionId: "session1", term: "FIRST", subjectId, status: "REGISTERED", departmentId: null });
}
async function marksheetWorkbook(subjectId = "") {
  const query = new URLSearchParams({ classId: "class1", sessionId: "session1", term: "FIRST", ...(subjectId ? { subjectId } : {}) });
  const response = await call(`/api/teacher/results/marksheet?${query}`, "admin");
  assert.equal(response.status, 200);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
  return workbook;
}
function marksheetColumnMap(workbook) {
  const values = workbook.getWorksheet("_Metadata").getSheetValues();
  return JSON.parse(values.find(row => row?.[1] === "columns")[2]);
}
async function uploadMarksheet(workbook, user = "admin", uploadedBytes = null) {
  const buffer = uploadedBytes || Buffer.from(await workbook.xlsx.writeBuffer()), form = new FormData();
  form.append("workbook", new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "completed.xlsx");
  return fetch(`${origin}/api/teacher/results/marksheet/preview`, { method: "POST", headers: { "x-user": user }, body: form });
}
async function confirmMarksheet(preview, workbook, user = "admin", token = preview.previewToken, uploadedBytes = null) {
  const buffer = uploadedBytes || Buffer.from(await workbook.xlsx.writeBuffer()), form = new FormData();
  form.append("workbook", new Blob([buffer], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), "completed.xlsx");
  return fetch(`${origin}/api/teacher/results/marksheet/confirm`, { method: "POST", headers: { "x-user": user, "x-marksheet-preview-token": token }, body: form });
}

test("subject marksheets use registered JSS and TC students, subject worksheet names, and readable filenames", async () => {
  const math = await createSubject("Basic Electricity / DC: Circuits?"); await assign("staff1", math.id); await createPeriod();
  await addRegistration("enroll1", math.id);
  for (const className of ["JSS 2", "TC2"]) {
    db.class[0].name = className;
    const response = await call(`/api/teacher/results/marksheet?classId=class1&sessionId=session1&term=FIRST&subjectId=${encodeURIComponent(math.id)}`, "teacher");
    assert.equal(response.status, 200);
    const filename = decodeURIComponent(response.headers.get("content-disposition").match(/filename\*=UTF-8''([^;]+)/i)[1]);
    assert.equal(filename, `Basic_Electricity_DC_Circuits__${className.replace(/ /g, "_")}_First_Term_2026-2027.xlsx`);
    const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
    const sheet = workbook.worksheets.find(item => !["Instructions", "_Metadata"].includes(item.name));
    assert.equal(sheet.name, "Basic Electricity   DC  Circuit");
    assert.equal(sheet.getCell("A5").value, 1, "subject sheet includes a serial number");
    assert.equal(sheet.getCell("B5").value, "SJ-001");
    assert.equal(sheet.getCell("B6").value, null, "unregistered students are not included in a subject sheet");
    const subjects = await json(await call("/api/teacher/results/marksheet/subjects?classId=class1&sessionId=session1&term=FIRST", "teacher"));
    assert.deepEqual(subjects, [{ id: math.id, name: math.name }]);
  }
});

test("online teacher roster sorts by surname, then first and middle names", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); const period = await createPeriod();
  db.student[0].firstName = "Zara"; db.student[0].lastName = "Able";
  db.student[1].firstName = "Ada"; db.student[1].lastName = "Zulu";
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  const response = await call(`/api/teacher/results/assignments/${db.teachingAssignment[0].id}/periods/${period.id}/roster`, "teacher");
  assert.equal(response.status, 200);
  assert.deepEqual((await json(response)).roster.map(row => row.studentId), ["SJ-001", "SJ-002"]);
});

test("subject import matches Student IDs, updates editable results, preserves blank cells, and reports unchanged rows", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); const period = await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  db.resultSubmission.push({ id: "draft-math", resultPeriodId: period.id, sessionId: "session1", classId: "class1", subjectId: math.id, teachingAssignmentId: db.teachingAssignment[0].id, status: "DRAFT" });
  db.studentSubjectResult.push({ id: "existing-math", resultPeriodId: period.id, studentId: "student1", enrollmentId: "enroll1", classId: "class1", sessionId: "session1", subjectId: math.id, submissionId: "draft-math", attendance: "PRESENT", ca1Score: 4, ca2Score: 5, ca3Score: 6, ca4Score: 7, caScore: 22, examScore: 31, totalScore: 53, grade: "C" });
  const workbook = await marksheetWorkbook(math.id), sheet = workbook.getWorksheet("Mathematics");
  assert.deepEqual([sheet.getCell("E5").value, sheet.getCell("F5").value, sheet.getCell("J5").value], [4, 5, 31]);
  sheet.getCell("C5").value = "Name is not used as the import key";
  sheet.getCell("F5").value = 8;
  const uploadedBytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const previewResponse = await uploadMarksheet(workbook, "admin", uploadedBytes), preview = await json(previewResponse);
  assert.equal(previewResponse.status, 200, JSON.stringify(preview));
  assert.deepEqual(preview.summary, { updatedRows: 1, unchangedRows: 1, rejectedRows: 0 });
  const confirmation = await confirmMarksheet(preview, workbook, "admin", preview.previewToken, uploadedBytes);
  assert.equal(confirmation.status, 201, JSON.stringify(await json(confirmation)));
  const stored = db.studentSubjectResult.find(row => row.id === "existing-math");
  assert.deepEqual([stored.ca1Score, stored.ca2Score, stored.ca3Score, stored.ca4Score, stored.caScore, stored.examScore, stored.totalScore], [4, 8, 6, 7, 25, 31, 56]);
  assert.equal(db.studentSubjectResult.some(row => row.enrollmentId === "enroll2"), false, "an entirely blank row does not create a score record");
  assert.equal(db.marksheetImport[0].affectedCount, 1);
});

test("subject import rejects duplicate and unknown IDs, invalid values, and altered subject context", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  const duplicate = await marksheetWorkbook(math.id), duplicateSheet = duplicate.getWorksheet("Mathematics");
  duplicateSheet.getCell("B6").value = duplicateSheet.getCell("B5").value;
  const duplicatePreview = await json(await uploadMarksheet(duplicate));
  assert.match(duplicatePreview.rejected.flatMap(row => row.reasons).join(" "), /Duplicate Student ID/);

  const unknown = await marksheetWorkbook(math.id); unknown.getWorksheet("Mathematics").getCell("B6").value = "UNKNOWN-ID";
  const unknownPreview = await json(await uploadMarksheet(unknown));
  assert.match(unknownPreview.rejected.flatMap(row => row.reasons).join(" "), /unknown or not enrolled/);

  const invalid = await marksheetWorkbook(math.id); invalid.getWorksheet("Mathematics").getCell("E5").value = 11;
  const invalidPreview = await json(await uploadMarksheet(invalid));
  assert.match(invalidPreview.rejected.flatMap(row => row.reasons).join(" "), /ca1Score must be a whole number/);

  const wrongSubject = await marksheetWorkbook(math.id), metadata = wrongSubject.getWorksheet("_Metadata");
  let subjectRow = 0; metadata.eachRow((row, rowNumber) => { if (row.getCell(1).value === "subjectId") subjectRow = rowNumber; });
  metadata.getCell(subjectRow, 2).value = "another-subject";
  const wrongContext = await uploadMarksheet(wrongSubject);
  const wrongContextBody = await json(wrongContext);
  assert.equal(wrongContext.status, 403, JSON.stringify(wrongContextBody));
  assert.match(wrongContextBody.error, /Selected subject is not registered/);
});

test("subject downloads and imports retain teacher authorization and submitted-result locks", async () => {
  const math = await createSubject("Mathematics"), art = await createSubject("Visual Arts");
  await assign("staff1", math.id); await assign("staff2", art.id); const period = await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll1", art.id);
  assert.equal((await call(`/api/teacher/results/marksheet?classId=class1&sessionId=session1&term=FIRST&subjectId=${art.id}`, "teacher")).status, 403);
  assert.equal((await call("/api/teacher/results/marksheet/subjects?classId=class1&sessionId=session1&term=FIRST", "helper")).status, 403);

  db.resultSubmission.push({ id: "submitted-math", resultPeriodId: period.id, sessionId: "session1", classId: "class1", subjectId: math.id, teachingAssignmentId: db.teachingAssignment.find(row => row.subjectId === math.id).id, status: "SUBMITTED" });
  const workbook = await marksheetWorkbook(math.id), sheet = workbook.getWorksheet("Mathematics");
  sheet.getCell("E5").value = 5;
  const preview = await json(await uploadMarksheet(workbook));
  assert.equal((await confirmMarksheet(preview, workbook)).status, 409);
  assert.equal(db.studentSubjectResult.length, 0);
});

test("Excel marksheet uses official identities, registered subject combinations, N/A and server-calculated draft scores", async () => {
  const math = await createSubject("Mathematics"), art = await createSubject("Visual Arts");
  await assign("staff1", math.id); await assign("staff2", art.id);
  const period = await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll1", art.id); await addRegistration("enroll2", math.id);
  const workbook = await marksheetWorkbook(), sheet = workbook.getWorksheet("Marks Entry"), columns = marksheetColumnMap(workbook);
  assert.equal(sheet.getCell("A5").value, "SJ-001"); assert.equal(sheet.getCell("B5").value, "Ada One");
  assert.equal(sheet.getCell("A6").value, "SJ-002"); assert.equal(sheet.getCell("B6").value, "Bola M Two");
  const artColumn = columns.find(column => column.subjectId === art.id), mathColumn = columns.find(column => column.subjectId === math.id);
  assert.equal(sheet.getRow(6).getCell(artColumn.firstCol).value, "N/A");
  assert.equal(sheet.getRow(5).getCell(mathColumn.firstCol + 4).value.formula, `SUM(${sheet.getRow(5).getCell(mathColumn.firstCol).address}:${sheet.getRow(5).getCell(mathColumn.firstCol + 3).address})`);
  assert.equal(sheet.getRow(5).getCell(mathColumn.firstCol).protection.locked, false, "score entry cells remain editable on the protected sheet");
  for (const rowNo of [5, 6]) for (const column of columns) {
    if (sheet.getRow(rowNo).getCell(column.firstCol).value === "N/A") continue;
    for (let offset = 0; offset < 4; offset++) sheet.getRow(rowNo).getCell(column.firstCol + offset).value = 8;
    sheet.getRow(rowNo).getCell(column.firstCol + 5).value = 50;
    sheet.getRow(rowNo).getCell(column.firstCol + 4).value = "malicious subtotal";
    sheet.getRow(rowNo).getCell(column.firstCol + 6).value = 999;
  }
  const uploadedBytes = Buffer.from(await workbook.xlsx.writeBuffer());
  const previewResponse = await uploadMarksheet(workbook, "admin", uploadedBytes), preview = await json(previewResponse);
  assert.equal(previewResponse.status, 200, JSON.stringify(preview)); assert.equal(preview.canConfirm, true); assert.equal(preview.accepted.length, 2);
  const mathPreview = preview.accepted[0].subjects.find(subject => subject.subjectId === math.id);
  assert.equal(mathPreview.caTotal, 32); assert.equal(mathPreview.total, 82, "uploaded formula totals are ignored");
  const confirmed = await confirmMarksheet(preview, workbook, "admin", preview.previewToken, uploadedBytes);
  assert.equal(confirmed.status, 201); assert.equal(db.studentSubjectResult.length, 3);
  assert.equal(db.studentSubjectResult[0].totalScore, 82); assert.equal(db.studentSubjectResult[0].submissionId, "resultSubmission-1");
  assert.ok(db.studentSubjectResult.every(row => db.resultSubmission.find(submission => submission.id === row.submissionId)?.status === "DRAFT"));
  assert.equal(db.marksheetImport.length, 1); assert.equal(db.marksheetImport[0].actorUserId, "admin");
  assert.equal((await confirmMarksheet(preview, workbook, "admin", preview.previewToken, uploadedBytes)).status, 409, "a replayed signed token cannot import the same workbook twice");
  assert.equal((await uploadMarksheet(workbook, "admin", uploadedBytes)).status, 409, "duplicate workbook hash is rejected for the exact uploaded file");
  assert.ok(period.id);
});

test("marksheet falls back to configured curriculum when legacy enrollments have no per-student registration rows", async () => {
  const math = await createSubject("Mathematics");
  await requireSubjects([math.id]);
  await createPeriod();
  assert.equal(db.studentSubjectRegistration.length, 0);
  const response = await call("/api/teacher/results/marksheet?classId=class1&sessionId=session1&term=FIRST", "admin");
  assert.equal(response.status, 200);
  const workbook = new ExcelJS.Workbook(); await workbook.xlsx.load(Buffer.from(await response.arrayBuffer()));
  assert.deepEqual(marksheetColumnMap(workbook).map(column => column.subjectId), [math.id]);
  assert.equal(workbook.getWorksheet("Marks Entry").getRow(5).getCell(4).value, null, "configured subject is available for score entry without writing a synthetic registration");
  assert.equal(db.studentSubjectRegistration.length, 0);
});

test("marksheet remains unavailable when neither registrations nor applicable curriculum requirements exist", async () => {
  await createPeriod();
  const response = await call("/api/teacher/results/marksheet?classId=class1&sessionId=session1&term=FIRST", "admin");
  assert.equal(response.status, 409);
  assert.match((await json(response)).error, /No registered subjects/);
});

test("marksheet preview rejects changed identities, duplicate IDs, missing and out-of-range scores", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  const workbook = await marksheetWorkbook(), sheet = workbook.getWorksheet("Marks Entry"), column = marksheetColumnMap(workbook)[0];
  sheet.getCell("B5").value = "Changed Official Name";
  sheet.getCell("A6").value = "SJ-001";
  for (const rowNo of [5, 6]) { for (let offset = 0; offset < 4; offset++) sheet.getRow(rowNo).getCell(column.firstCol + offset).value = 5; sheet.getRow(rowNo).getCell(column.firstCol + 5).value = 30; }
  sheet.getRow(5).getCell(column.firstCol + 1).value = null;
  sheet.getRow(6).getCell(column.firstCol).value = 11;
  const response = await uploadMarksheet(workbook), preview = await json(response);
  assert.equal(response.status, 200); assert.equal(preview.canConfirm, false);
  const reasons = preview.rejected.flatMap(row => row.reasons).join(" ");
  assert.match(reasons, /name does not match/); assert.match(reasons, /Duplicate Student ID/); assert.match(reasons, /missing from the workbook/); assert.match(reasons, /missing or non-integer required scores/); assert.match(reasons, /outside CA/);
  assert.equal((await confirmMarksheet(preview, workbook)).status, 409);
  assert.equal(db.studentSubjectResult.length, 0);
});

test("marksheet confirmation requires a valid short-lived token and the exact previewed workbook", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  const workbook = await marksheetWorkbook(), column = marksheetColumnMap(workbook)[0];
  for (const rowNo of [5, 6]) { for (let offset = 0; offset < 4; offset++) workbook.getWorksheet("Marks Entry").getRow(rowNo).getCell(column.firstCol + offset).value = 5; workbook.getWorksheet("Marks Entry").getRow(rowNo).getCell(column.firstCol + 5).value = 30; }
  const preview = await json(await uploadMarksheet(workbook));
  assert.equal((await confirmMarksheet(preview, workbook, "admin", `${preview.previewToken}x`)).status, 409, "tampered preview tokens are rejected");
  workbook.getWorksheet("Marks Entry").getCell(`${String.fromCharCode(64 + column.firstCol)}5`).value = 4;
  assert.equal((await confirmMarksheet(preview, workbook)).status, 409, "confirmation rejects a changed workbook even when the actor has a valid token");
  assert.equal(db.studentSubjectResult.length, 0);
});

test("marksheet parser rejects excessive worksheets and populated dimensions before import", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  const workbook = await marksheetWorkbook();
  workbook.addWorksheet("Unexpected");
  const tooManySheets = await uploadMarksheet(workbook);
  assert.equal(tooManySheets.status, 400);
  assert.match((await json(tooManySheets)).error, /worksheets/i);

  const normal = await marksheetWorkbook();
  normal.getWorksheet("Marks Entry").getCell("QXZ5").value = 1;
  const tooWide = await uploadMarksheet(normal);
  assert.equal(tooWide.status, 400);
  assert.match((await json(tooWide)).error, /rows or columns/i);

  const highlyCompressed = await marksheetWorkbook();
  highlyCompressed.getWorksheet("Instructions").getCell("A20").value = "A".repeat(1_200_000);
  const expansion = await uploadMarksheet(highlyCompressed);
  assert.equal(expansion.status, 400);
  assert.match((await json(expansion)).error, /safe processing limits/i);
});

test("marksheet access enforces RESULTS_ENTRY, teacher assignments and protects existing scores", async () => {
  const math = await createSubject("Mathematics"), art = await createSubject("Visual Arts");
  await assign("staff1", math.id); await assign("staff2", art.id); await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll1", art.id);
  assert.equal((await call("/api/teacher/results/marksheet?classId=class1&sessionId=session1&term=FIRST", "helper")).status, 403);
  const teacherDownload = await call("/api/teacher/results/marksheet?classId=class1&sessionId=session1&term=FIRST", "teacher");
  assert.equal(teacherDownload.status, 200);
  const teacherWorkbook = new ExcelJS.Workbook(); await teacherWorkbook.xlsx.load(Buffer.from(await teacherDownload.arrayBuffer()));
  assert.deepEqual(marksheetColumnMap(teacherWorkbook).map(column => column.subjectId), [math.id]);
  const workbook = await marksheetWorkbook(), sheet = workbook.getWorksheet("Marks Entry"), column = marksheetColumnMap(workbook).find(item => item.subjectId === math.id);
  const unauthorizedUpload = await uploadMarksheet(workbook, "teacher");
  assert.equal(unauthorizedUpload.status, 403, "staff cannot import another teacher's subject columns");
  for (let offset = 0; offset < 4; offset++) sheet.getRow(5).getCell(column.firstCol + offset).value = 5;
  sheet.getRow(5).getCell(column.firstCol + 5).value = 30;
  const preview = await json(await uploadMarksheet(workbook));
  db.studentSubjectResult.push({ id: "preexisting", resultPeriodId: db.resultPeriod[0].id, studentId: "student1", enrollmentId: "enroll1", classId: "class1", sessionId: "session1", subjectId: math.id, submissionId: "prior", caScore: 1, examScore: 2, totalScore: 3 });
  const result = await confirmMarksheet(preview, workbook);
  assert.equal(result.status, 409); assert.equal(db.studentSubjectResult.length, 1, "existing score was not overwritten"); assert.equal(db.marksheetImport.length, 0);
});

test("marksheet import transaction rolls back submissions and scores if audit creation fails", async () => {
  const math = await createSubject("Mathematics"); await assign("staff1", math.id); await createPeriod();
  await addRegistration("enroll1", math.id); await addRegistration("enroll2", math.id);
  const workbook = await marksheetWorkbook(), sheet = workbook.getWorksheet("Marks Entry"), column = marksheetColumnMap(workbook)[0];
  for (const rowNo of [5, 6]) { for (let offset = 0; offset < 4; offset++) sheet.getRow(rowNo).getCell(column.firstCol + offset).value = 5; sheet.getRow(rowNo).getCell(column.firstCol + 5).value = 30; }
  const preview = await json(await uploadMarksheet(workbook));
  const originalCreate = prisma.marksheetImport.create;
  prisma.marksheetImport.create = async () => { throw new Error("simulated audit write failure"); };
  try {
    const response = await confirmMarksheet(preview, workbook);
    assert.equal(response.status, 500);
  } finally { prisma.marksheetImport.create = originalCreate; }
  assert.equal(db.studentSubjectResult.length, 0); assert.equal(db.resultSubmission.length, 0); assert.equal(db.marksheetImport.length, 0);
});

test("student results can be filtered by session and term without exposing unpublished or another student's rows", async () => {
  const math = await createSubject("Mathematics");
  db.session.push({ id: "session2", name: "2027/2028" });
  db.student.push({ id: "student3", userId: "anotherStudent", studentId: "SJ-003" });
  db.enrollment.push({ id: "enroll3", studentId: "student1", classId: "class1", sessionId: "session2", status: "ENROLLED" });
  const first = await prisma.resultPeriod.create({ data: { sessionId: "session1", term: "FIRST" } });
  const second = await prisma.resultPeriod.create({ data: { sessionId: "session1", term: "SECOND" } });
  const otherSession = await prisma.resultPeriod.create({ data: { sessionId: "session2", term: "FIRST" } });
  const unpublished = await prisma.resultPeriod.create({ data: { sessionId: "session2", term: "SECOND" } });
  const makeResult = (id, studentId, enrollmentId, period, sessionId, totalScore) => ({ id, resultPeriodId: period.id, studentId, enrollmentId, classId: "class1", sessionId, subjectId: math.id, submissionId: `submission-${id}`, attendance: "PRESENT", caScore: 30, examScore: totalScore - 30, totalScore });
  db.studentSubjectResult.push(
    makeResult("r-first", "student1", "enroll1", first, "session1", 75),
    makeResult("r-second", "student1", "enroll1", second, "session1", 85),
    makeResult("r-other-session", "student1", "enroll3", otherSession, "session2", 90),
    makeResult("r-unpublished", "student1", "enroll3", unpublished, "session2", 99),
    makeResult("r-other-student", "student3", "enroll2", first, "session1", 100)
  );
  db.classResultPublication.push(
    { id: "pub-first", resultPeriodId: first.id, classId: "class1" },
    { id: "pub-second", resultPeriodId: second.id, classId: "class1" },
    { id: "pub-other-session", resultPeriodId: otherSession.id, classId: "class1" }
  );

  const allOwnPublished = await json(await call("/api/student/results", "studentUser"));
  assert.deepEqual(allOwnPublished.map(row => row.totalScore), [75, 85, 90]);
  assert.equal(allOwnPublished.some(row => row.totalScore === 99 || row.totalScore === 100), false);
  const oneSession = await json(await call("/api/student/results?sessionId=session1", "studentUser"));
  assert.deepEqual(oneSession.map(row => row.term), ["FIRST", "SECOND"]);
  const oneTerm = await json(await call("/api/student/results?sessionId=session1&term=SECOND", "studentUser"));
  assert.deepEqual(oneTerm.map(row => row.totalScore), [85]);
});
