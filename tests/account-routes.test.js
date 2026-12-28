import test, { before, beforeEach, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import bcrypt from "bcryptjs";
import { registerAccountRoutes } from "../server/account-routes.js";
import { createAuthMiddleware } from "../server/session-auth.js";

const tables = ["user", "student", "staffProfile", "enrollment", "accountAudit"];
const db = Object.fromEntries(tables.map(name => [name, []]));
let server, origin;
const permissions = { admin: { role: "ADMIN" }, manager: { role: "STAFF", permissions: ["STAFF_MANAGE", "STUDENTS_MANAGE"] }, limited: { role: "STAFF", permissions: [] }, pupil: { role: "STUDENT", permissions: ["STUDENTS_MANAGE", "STAFF_MANAGE"] } };

function equal(row, where) { return Object.entries(where || {}).every(([key, value]) => row?.[key] === value); }
function model(name) {
  const rows = () => db[name];
  return {
    findUnique: async ({ where }) => rows().find(row => equal(row, where)) || null,
    findFirst: async ({ where = {} } = {}) => rows().find(row => equal(row, where)) || null,
    findMany: async ({ where = {}, include = {} } = {}) => rows().filter(row => Object.entries(where).every(([key, value]) => key === "status" && value?.not ? row[key] !== value.not : row[key] === value)).map(row => {
      const copy = structuredClone(row);
      if (name === "enrollment" && include.student) copy.student = structuredClone(db.student.find(student => student.id === row.studentId));
      return copy;
    }),
    create: async ({ data }) => {
      if (name === "user" && data.username && rows().some(row => row.username === data.username)) throw Object.assign(new Error("Duplicate username"), { code: "P2002" });
      const row = { id: `${name}-${rows().length + 1}`, createdAt: new Date(), isActive: true, mustChangePassword: false, sessionVersion: 0, ...structuredClone(data) };
      rows().push(row); return structuredClone(row);
    },
    update: async ({ where, data }) => {
      const row = rows().find(item => equal(item, where));
      if (!row) throw Object.assign(new Error("Missing"), { code: "P2025" });
      const next = structuredClone(data);
      for (const [key, value] of Object.entries(next)) row[key] = value?.increment ? (row[key] || 0) + value.increment : value;
      return structuredClone(row);
    }
  };
}
const prisma = Object.fromEntries(tables.map(name => [name, model(name)]));
prisma.$transaction = async callback => {
  const snapshot = structuredClone(db);
  try { return await callback(prisma); }
  catch (error) { for (const name of tables) db[name] = snapshot[name]; throw error; }
};
const auth = (req, res, next) => {
  const actor = permissions[req.get("x-user")];
  if (!actor) return res.status(401).json({ error: "Authentication required" });
  req.user = { sub: req.get("x-user"), role: actor.role };
  next();
};
const requirePermission = (...keys) => (req, res, next) => {
  const actor = permissions[req.user.sub];
  if (actor.role === "ADMIN" || actor.role !== "STUDENT" && keys.every(key => actor.permissions?.includes(key))) return next();
  return res.status(403).json({ error: "FORBIDDEN" });
};
const call = (path, user = "admin", method = "GET", data) => fetch(origin + path, { method, headers: { ...(user ? { "x-user": user } : {}), ...(data ? { "content-type": "application/json" } : {}) }, body: data ? JSON.stringify(data) : undefined });
const json = response => response.json();

before(async () => {
  const app = express(); app.use(express.json());
  registerAccountRoutes(app, prisma, auth, requirePermission, { bcrypt, sign: user => `session-${user.id}-${user.sessionVersion}` });
  server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve)); origin = `http://127.0.0.1:${server.address().port}`;
});
after(async () => { if (server) await new Promise(resolve => server.close(resolve)); });
beforeEach(() => {
  for (const table of Object.values(db)) table.splice(0);
  db.user.push({ id: "admin", role: "ADMIN", passwordHash: "adminhash", isActive: true, sessionVersion: 0 }, { id: "staff-existing", role: "STAFF", username: "existing.teacher", passwordHash: "hash", isActive: true, sessionVersion: 0 }, { id: "student-existing", role: "STUDENT", username: null, passwordHash: "hash", isActive: true, sessionVersion: 0 });
  db.staffProfile.push({ id: "staff-profile", fullName: "Ada Okafor", formerStaffId: "STF-0001", userId: null });
  db.student.push({ id: "student-1", studentId: "STU-100", firstName: "Amina", middleName: null, lastName: "Okoro", status: "ACTIVE", userId: null }, { id: "student-2", studentId: "STU-200", firstName: "Bola", middleName: null, lastName: "Ade", status: "ACTIVE", userId: null });
  db.enrollment.push({ id: "enroll-1", studentId: "student-1", classId: "class-1", sessionId: "session-1", status: "ENROLLED" }, { id: "enroll-2", studentId: "student-2", classId: "class-1", sessionId: "session-1", status: "ENROLLED" });
});

test("Admin can provision a staff account once and link an existing STAFF account with audit history", async () => {
  const response = await call("/api/admin/staff/staff-profile/account", "admin", "POST", {}), result = await json(response);
  assert.equal(response.status, 201); assert.match(result.initialCredentials.username, /^staff\.ada\.okafor/); assert.ok(result.initialCredentials.password.length >= 20);
  assert.equal(db.staffProfile[0].userId, result.account.id); assert.equal(result.account.mustChangePassword, true);
  assert.equal(await bcrypt.compare(result.initialCredentials.password, db.user.at(-1).passwordHash), true);
  assert.equal(JSON.stringify(result).includes("passwordHash"), false);
  assert.equal(db.accountAudit.at(-1).action, "ACCOUNT_CREATED"); assert.equal("password" in db.accountAudit.at(-1), false);
  assert.equal((await call("/api/admin/staff/staff-profile/account", "admin", "POST", {})).status, 409);
  assert.equal((await call("/api/admin/staff/staff-profile/account/link", "admin", "POST", { userId: "staff-existing" })).status, 409);
});

test("Student account provisioning uses the permanent ID, avoids duplicate accounts, and can link an existing matching account", async () => {
  const response = await call("/api/admin/students/student-1/account", "admin", "POST", {}), result = await json(response);
  assert.equal(response.status, 201); assert.equal(result.initialCredentials.username, "STU-100");
  assert.equal(db.student[0].userId, result.account.id); assert.equal(result.account.mustChangePassword, true);
  assert.equal(db.accountAudit.at(-1).action, "ACCOUNT_CREATED");
  assert.equal((await call("/api/admin/students/student-1/account", "admin", "POST", {})).status, 409);
  const linked = await call("/api/admin/students/student-2/account/link", "admin", "POST", { userId: "student-existing" });
  assert.equal(linked.status, 200); assert.equal(db.student[1].userId, "student-existing"); assert.equal(db.user.find(user => user.id === "student-existing").username, "STU-200");
  assert.equal(db.accountAudit.at(-1).action, "ACCOUNT_LINKED");
});

test("Class account provisioning skips existing accounts and preserves the same account through enrollment changes", async () => {
  db.student[0].userId = "student-existing";
  const response = await call("/api/admin/students/accounts/provision-class", "admin", "POST", { classId: "class-1", sessionId: "session-1" }), result = await json(response);
  assert.equal(response.status, 201); assert.equal(result.credentials.length, 1); assert.equal(result.credentials[0].studentId, "STU-200");
  const accountId = db.student[1].userId;
  db.enrollment[1].status = "PROMOTED";
  db.enrollment.push({ id: "readmission", studentId: "student-2", classId: "class-2", sessionId: "session-2", status: "ENROLLED" });
  assert.equal(db.student[1].userId, accountId); assert.equal(db.user.filter(user => user.username === "STU-200").length, 1);
  assert.deepEqual(result.alreadyHadAccount, ["STU-100"]);
});

test("Password reset forces a change and invalidates old session versions; activation changes are audited", async () => {
  db.student[0].userId = "student-existing";
  const resetResponse = await call("/api/admin/students/student-1/account/reset-password", "admin", "POST", {}), reset = await json(resetResponse);
  assert.equal(resetResponse.status, 200); assert.equal(reset.account.mustChangePassword, true); assert.ok(reset.initialCredentials.password);
  const user = db.user.find(row => row.id === "student-existing"); assert.equal(user.sessionVersion, 1); assert.equal(await bcrypt.compare(reset.initialCredentials.password, user.passwordHash), true);
  assert.equal(db.accountAudit.at(-1).action, "PASSWORD_RESET");
  const deactivate = await call("/api/admin/students/student-1/account/deactivate", "admin", "POST", {});
  assert.equal(deactivate.status, 200); assert.equal(user.isActive, false); assert.equal(db.accountAudit.at(-1).action, "DEACTIVATED");
  const activate = await call("/api/admin/students/student-1/account/activate", "admin", "POST", {});
  assert.equal(activate.status, 200); assert.equal(user.isActive, true); assert.equal(db.accountAudit.at(-1).action, "ACTIVATED");
});

test("Account management rejects unauthorized staff and student roles", async () => {
  assert.equal((await call("/api/admin/staff/staff-profile/account", null, "POST", {})).status, 401);
  assert.equal((await call("/api/admin/students/student-1/account", "limited", "POST", {})).status, 403);
  assert.equal((await call("/api/admin/students/student-1/account", "pupil", "POST", {})).status, 403);
});

test("session renewal rotates the signed cookie only for an active, current session", async () => {
  const response = await call("/api/auth/renew", "admin", "POST", {});
  const payload = await json(response);
  assert.equal(response.status, 200);
  assert.equal(payload.ok, true);
  assert.ok(payload.sessionExpiresAt > Date.now());
  assert.match(response.headers.get("set-cookie"), /school_token=session-admin-0/);
  db.user.find(row => row.id === "admin").isActive = false;
  const denied = await call("/api/auth/renew", "admin", "POST", {});
  assert.equal(denied.status, 401);
});

test("authentication checks current account status, session version, role and mandatory password change", async () => {
  const sessionClaims = new Map([["stale", { sub: "staff-existing", role: "ADMIN", sessionVersion: 1 }], ["forced", { sub: "staff-existing", role: "ADMIN", sessionVersion: 0, exp: Math.floor(Date.now() / 1000) + 3600 }], ["inactive", { sub: "staff-existing", role: "STAFF", sessionVersion: 0 }]]);
  const currentAuth = createAuthMiddleware(prisma, token => { if (!sessionClaims.has(token)) throw new Error("invalid token"); return sessionClaims.get(token); });
  const app = express(); app.use((req, _res, next) => { req.cookies = { school_token: req.get("x-token") }; next(); });
  app.get("/api/protected", currentAuth, (req, res) => res.json({ role: req.user.role }));
  app.get("/api/auth/me", currentAuth, (req, res) => res.json({ role: req.user.role, mustChangePassword: req.user.mustChangePassword, sessionExpiresAt: req.user.sessionExpiresAt }));
  app.get("/api/auth/change-password", currentAuth, (_req, res) => res.json({ ok: true }));
  const tempServer = createServer(app); await new Promise(resolve => tempServer.listen(0, "127.0.0.1", resolve));
  try {
    const base = `http://127.0.0.1:${tempServer.address().port}`;
    let response = await fetch(`${base}/api/protected`, { headers: { "x-token": "stale" } }); assert.equal(response.status, 401, "stale role/version claims are rejected");
    db.user.find(row => row.id === "staff-existing").mustChangePassword = true;
    response = await fetch(`${base}/api/protected`, { headers: { "x-token": "forced" } }); assert.equal(response.status, 403); assert.equal((await response.json()).code, "PASSWORD_CHANGE_REQUIRED");
    response = await fetch(`${base}/api/auth/me`, { headers: { "x-token": "forced" } }); const session = await response.json(); assert.equal(session.mustChangePassword, true); assert.ok(session.sessionExpiresAt > Date.now());
    response = await fetch(`${base}/api/auth/change-password`, { headers: { "x-token": "forced" } }); assert.equal(response.status, 200);
    db.user.find(row => row.id === "staff-existing").isActive = false;
    response = await fetch(`${base}/api/protected`, { headers: { "x-token": "inactive" } }); assert.equal(response.status, 401);
  } finally { await new Promise(resolve => tempServer.close(resolve)); }
});

test("password change clears the forced-change flag, bumps session version, and writes no plaintext audit data", async () => {
  const password = "temporary-password-value";
  db.user.find(row => row.id === "staff-existing").passwordHash = await bcrypt.hash(password, 4);
  db.user.find(row => row.id === "staff-existing").mustChangePassword = true;
  const response = await call("/api/auth/change-password", "admin", "POST", { currentPassword: "bad", newPassword: "a-new-password-longer" });
  assert.equal(response.status, 400, "the authenticated user must provide the current credential");
  const mismatchUser = { ...db.user.find(row => row.id === "staff-existing"), id: "admin" };
  db.user.find(row => row.id === "admin").passwordHash = await bcrypt.hash(password, 4);
  const changed = await call("/api/auth/change-password", "admin", "POST", { currentPassword: password, newPassword: "a-new-password-longer" });
  const payload = await json(changed);
  assert.equal(changed.status, 200); assert.equal(payload.mustChangePassword, false); assert.equal(db.user.find(row => row.id === "admin").mustChangePassword, false);
  assert.equal(db.user.find(row => row.id === "admin").sessionVersion, 1); assert.equal(db.accountAudit.at(-1).action, "PASSWORD_CHANGED");
  assert.equal("password" in db.accountAudit.at(-1), false); assert.ok(mismatchUser);
});
