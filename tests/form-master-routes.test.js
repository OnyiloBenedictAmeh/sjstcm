import test, { before, after, beforeEach } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { parseStudentCsv, registerFormMasterRoutes } from "../server/form-master-routes.js";

const tables = ["staffProfile", "formMasterAssignment", "class", "session", "student", "enrollment", "pendingStudentRegistration"];
const db = Object.fromEntries(tables.map(name => [name, []]));
const users = { admin: "ADMIN", fm: "STAFF", other: "STAFF", revoked: "STAFF", former: "STAFF", student: "STUDENT" };
const grants = { fm: ["FORM_CLASS_MANAGE"], other: ["FORM_CLASS_MANAGE"], former: ["FORM_CLASS_MANAGE"], revoked: [] };
let server, origin;

function matches(row, where = {}) {
  return Object.entries(where).every(([key, expected]) => {
    if (key === "OR") return expected.some(item => matches(row, item));
    if (key === "AND") return expected.every(item => matches(row, item));
    if (expected && typeof expected === "object" && !(expected instanceof Date)) {
      if ("in" in expected) return expected.in.includes(row[key]);
      if ("equals" in expected) return expected.mode === "insensitive" ? String(row[key] || "").toLowerCase() === String(expected.equals).toLowerCase() : row[key] === expected.equals;
      return Object.entries(expected).every(([subkey, value]) => row[key]?.[subkey] === value);
    }
    if (expected instanceof Date) return new Date(row[key]).getTime() === expected.getTime();
    return row[key] === expected;
  });
}

function model(name) {
  const rows = () => db[name];
  const hydrate = (row, include = {}) => {
    const copy = structuredClone(row);
    if (include.student && name === "enrollment") copy.student = structuredClone(db.student.find(item => item.id === row.studentId));
    if (name === "formMasterAssignment") {
      if (include.class) copy.class = structuredClone(db.class.find(item => item.id === row.classId));
      if (include.session) copy.session = structuredClone(db.session.find(item => item.id === row.sessionId));
      if (include.staffProfile) copy.staffProfile = structuredClone(db.staffProfile.find(item => item.id === row.staffProfileId));
    }
    if (name === "pendingStudentRegistration") {
      if (include.class) copy.class = structuredClone(db.class.find(item => item.id === row.classId));
      if (include.session) copy.session = structuredClone(db.session.find(item => item.id === row.sessionId));
      if (include.requestedBy) copy.requestedBy = { email: row.requestedByUserId + "@school.test" };
    }
    if (name === "staffProfile" && include.user) copy.user = { role: row.userRole || "STAFF" };
    return copy;
  };
  return {
    findUnique: async ({ where, include }) => { const [key, value] = Object.entries(where)[0]; const row = rows().find(item => item[key] === value); return row ? hydrate(row, include) : null; },
    findFirst: async ({ where = {}, include } = {}) => { const row = rows().find(item => matches(item, where)); return row ? hydrate(row, include) : null; },
    findMany: async ({ where = {}, include } = {}) => rows().filter(row => {
      if (name === "staffProfile" && where.user && row.userRole !== where.user.role) return false;
      return matches(row, where);
    }).map(row => hydrate(row, include)),
    create: async ({ data }) => {
      const unique = name === "enrollment" ? row => row.studentId === data.studentId && row.sessionId === data.sessionId : name === "formMasterAssignment" ? row => row.classId === data.classId && row.sessionId === data.sessionId : name === "pendingStudentRegistration" && data.identityKey ? row => row.identityKey === data.identityKey : name === "student" ? row => row.studentId === data.studentId : null;
      if (unique && rows().some(unique)) throw Object.assign(new Error("Unique"), { code: "P2002" });
      const row = { id: `${name}-${rows().length + 1}`, createdAt: new Date(), ...(name === "pendingStudentRegistration" ? { status: "PENDING" } : {}), ...structuredClone(data) };
      rows().push(row);
      return structuredClone(row);
    },
    update: async ({ where, data }) => { const row = rows().find(item => matches(item, where)); if (!row) throw Object.assign(new Error(), { code: "P2025" }); Object.assign(row, structuredClone(data)); return structuredClone(row); }
  };
}
const prisma = Object.fromEntries(tables.map(name => [name, model(name)]));
prisma.$transaction = callback => callback(prisma);
const auth = (req, res, next) => {
  const user = req.get("x-user");
  if (!users[user]) return res.status(401).json({ error: "Authentication required" });
  req.user = { sub: user, role: users[user] };
  next();
};
const allow = (...roles) => (req, res, next) => roles.includes(req.user.role) ? next() : res.status(403).json({ error: "Forbidden" });
const requirePermission = (...required) => (req, res, next) => req.user.role === "ADMIN" || required.every(key => grants[req.user.sub]?.includes(key)) ? next() : res.status(403).json({ error: "FORBIDDEN" });

before(async () => {
  const app = express(); app.use(express.json({ limit: "2mb" }));
  registerFormMasterRoutes(app, prisma, auth, allow, requirePermission);
  server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  for (const rows of Object.values(db)) rows.splice(0);
  grants.fm = ["FORM_CLASS_MANAGE"];
  db.class.push({ id: "c1", name: "JSS 1" }, { id: "c2", name: "JSS 2" });
  db.session.push({ id: "y1", name: "2026/2027" });
  db.staffProfile.push(
    { id: "p1", userId: "fm", fullName: "Form Master", employmentStatus: "CURRENT", userRole: "STAFF" },
    { id: "p2", userId: "other", fullName: "Other Teacher", employmentStatus: "CURRENT", userRole: "STAFF" },
    { id: "p3", userId: "former", fullName: "Former Staff", employmentStatus: "FORMER", userRole: "STAFF" },
    { id: "p4", userId: "revoked", fullName: "Revoked Staff", employmentStatus: "CURRENT", userRole: "STAFF" }
  );
  db.formMasterAssignment.push({ id: "a1", staffProfileId: "p1", classId: "c1", sessionId: "y1" }, { id: "a2", staffProfileId: "p2", classId: "c2", sessionId: "y1" });
  db.student.push({ id: "s1", studentId: "SJ-100", firstName: "Ada", middleName: null, lastName: "Okafor", dateOfBirth: new Date("2012-04-05T00:00:00Z"), email: "ada@example.com", status: "ACTIVE" }, { id: "s2", studentId: "SJ-200", firstName: "Bola", middleName: null, lastName: "Ojo", email: null, status: "ACTIVE" });
  db.enrollment.push({ id: "e1", studentId: "s2", classId: "c2", sessionId: "y1", status: "ENROLLED" });
});

const call = (path, user, method = "GET", body) => fetch(origin + path, { method, headers: { ...(user ? { "x-user": user } : {}), ...(body ? { "content-type": "application/json" } : {}) }, body: body ? JSON.stringify(body) : undefined });

test("CSV parser supports quoted fields and reports malformed or oversized input", () => {
  const parsed = parseStudentCsv('Student Name,Student ID\r\n"Ada, Mary Okafor",SJ-100\r\n');
  assert.equal(parsed.rows[0].firstName, "Ada,");
  assert.equal(parsed.rows[0].middleName, "Mary");
  assert.equal(parsed.rows[0].lastName, "Okafor");
  assert.match(parseStudentCsv('First Name,Last Name\n"Ada,Okafor').error, /unclosed/);
  assert.match(parseStudentCsv("x".repeat(500001)).error, /500 KB/);
  assert.match(parseStudentCsv("First Name,Other\nAda,O").error, /Last Name/);
});

test("Form Master authorization is current, permissioned and isolated to assigned class", async () => {
  assert.equal((await call("/api/form-master/assignments", null)).status, 401);
  assert.equal((await call("/api/form-master/assignments", "student")).status, 403);
  assert.equal((await call("/api/form-master/assignments", "revoked")).status, 403);
  assert.equal((await call("/api/form-master/assignments", "former")).status, 403);
  const own = await call("/api/form-master/assignments", "fm");
  assert.equal(own.status, 200);
  assert.deepEqual((await own.json()).map(item => item.classId), ["c1"]);
  assert.equal((await call("/api/form-master/classes/c2/sessions/y1/roster", "fm")).status, 403);
  assert.equal((await call("/api/form-master/classes/c2/sessions/y1/import", "fm", "POST", { csvText: "First Name,Last Name\nFresh,Student" })).status, 403);
  assert.equal((await call("/api/form-master/classes/c2/sessions/y1/roster", "other")).status, 200);
});

test("existing students match by permanent ID or email and enrollment never changes their ID", async () => {
  const path = "/api/form-master/classes/c1/sessions/y1/import";
  const response = await call(path, "fm", "POST", { csvText: "First Name,Last Name,Student ID\nAda,Okafor,SJ-100\n" });
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.summary.enrolled, 1);
  assert.equal(db.enrollment.find(row => row.classId === "c1").studentId, "s1");
  assert.equal(db.student[0].studentId, "SJ-100");
  const emailMatch = await call("/api/form-master/classes/c1/sessions/y1/preview", "fm", "POST", { csvText: "First Name,Last Name,Email\nAda,Okafor,ADA@example.com\n" });
  assert.equal((await emailMatch.json()).rows[0].status, "ALREADY_ENROLLED", "email can match an existing identity without changing its ID");

  const mismatch = await call("/api/form-master/classes/c1/sessions/y1/roster", "fm", "POST", { studentId: "SJ-100", firstName: "Wrong", lastName: "Person" });
  assert.equal(mismatch.status, 400);
  assert.equal(db.student[0].studentId, "SJ-100");
});

test("individual entry can enroll an existing student by a reliable email match", async () => {
  const response = await call("/api/form-master/classes/c1/sessions/y1/roster", "fm", "POST", { firstName: "Ada", lastName: "Okafor", email: "ada@example.com" });
  assert.equal(response.status, 201);
  assert.equal((await response.json()).type, "ENROLLED");
  assert.equal(db.student[0].studentId, "SJ-100");
  assert.equal(db.enrollment.find(row => row.classId === "c1").studentId, "s1");
});

test("preview warns about duplicates and invalid CSV data without silently dropping rows", async () => {
  const response = await call("/api/form-master/classes/c1/sessions/y1/preview", "fm", "POST", { csvText: "First Name,Last Name,Student ID,Date of Birth\nAda,Okafor,SJ-100,2012-04-05\nAda,Okafor,SJ-100,2012-04-05\nNew,Student,,2020-02-30\n" });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.deepEqual(body.rows.map(row => row.status), ["MATCHED", "DUPLICATE_FILE_ROW", "INVALID"]);
  assert.equal(body.summary.total, 3);
  assert.equal(body.summary.rejected, 2);
});

test("new identities enter central ID approval before student creation; approval creates enrollment", async () => {
  const importResponse = await call("/api/form-master/classes/c1/sessions/y1/import", "fm", "POST", { csvText: "First Name,Last Name,Date of Birth\nChika,Eze,2012-05-06\n" });
  const imported = await importResponse.json();
  assert.equal(imported.summary.pendingRegistrations, 1);
  assert.equal(db.student.length, 2, "Form Master import does not create a student or invent an ID");
  assert.equal(db.pendingStudentRegistration.length, 1);
  const requestId = imported.rows[0].registrationId;
  assert.ok(requestId, JSON.stringify(imported));
  const approved = await call(`/api/admin/student-registration-requests/${requestId}/approve`, "admin", "POST", { studentId: "CENTRAL-APPROVED-900" });
  assert.equal(approved.status, 200);
  const result = await approved.json();
  assert.equal(result.student.studentId, "CENTRAL-APPROVED-900");
  assert.equal(db.enrollment.find(row => row.studentId === result.student.id).classId, "c1");
  assert.equal(db.pendingStudentRegistration[0].status, "APPROVED");
});

test("duplicate import rows and unknown permanent IDs are explicitly rejected", async () => {
  const response = await call("/api/form-master/classes/c1/sessions/y1/import", "fm", "POST", { csvText: "First Name,Last Name,Student ID\nFresh,Name,,\nFresh,Name,,\nUnknown,Identity,SJ-404\n" });
  const body = await response.json();
  assert.equal(response.status, 200);
  assert.equal(body.rows[0].status, "PENDING_REGISTRATION");
  assert.equal(body.rows[1].status, "DUPLICATE_FILE_ROW");
  assert.equal(body.rows[2].status, "REJECTED");
  assert.equal(body.summary.rejected, 2);
});
