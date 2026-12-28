import bcryptDefault from "bcryptjs";
import { randomBytes } from "node:crypto";

const COOKIE_OPTIONS = { httpOnly: true, path: "/", sameSite: "lax", secure: process.env.NODE_ENV === "production", maxAge: 8 * 60 * 60 * 1000 };
const clean = value => typeof value === "string" ? value.trim() : "";
const temporaryPassword = () => randomBytes(15).toString("base64url");
const namePart = value => String(value || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, ".").replace(/^\.|\.$/g, "").slice(0, 40);
const userPublic = user => user && ({ id: user.id, username: user.username, email: user.email, role: user.role, isActive: user.isActive, mustChangePassword: user.mustChangePassword, createdAt: user.createdAt });

export async function provisionStudentPortalAccount(tx, student, actorUserId, bcrypt = bcryptDefault) {
  if (student.userId) throw Object.assign(new Error("This student already has a portal account."), { code: "ACCOUNT_EXISTS" });
  const existing = await tx.user.findUnique({ where: { username: student.studentId } });
  if (existing) {
    if (existing.role !== "STUDENT") throw Object.assign(new Error("The permanent Student ID is already used by a non-student account."), { code: "USERNAME_CONFLICT" });
    const linkedStudent = await tx.student.findUnique({ where: { userId: existing.id }, select: { id: true } });
    if (linkedStudent && linkedStudent.id !== student.id) throw Object.assign(new Error("This account is already linked to another student."), { code: "ACCOUNT_LINKED" });
    await tx.student.update({ where: { id: student.id }, data: { userId: existing.id } });
    await tx.accountAudit.create({ data: { targetUserId: existing.id, actorUserId, action: "ACCOUNT_LINKED", reason: `Linked student record ${student.studentId}.` } });
    return { account: userPublic(existing), credentials: null, linked: true };
  }
  const password = temporaryPassword();
  const account = await tx.user.create({ data: { username: student.studentId, email: null, role: "STUDENT", passwordHash: await bcrypt.hash(password, 12), isActive: true, mustChangePassword: true } });
  await tx.student.update({ where: { id: student.id }, data: { userId: account.id } });
  await tx.accountAudit.create({ data: { targetUserId: account.id, actorUserId, action: "ACCOUNT_CREATED", reason: `Student portal account for ${student.studentId}.` } });
  return { account: userPublic(account), credentials: { username: student.studentId, password }, linked: false };
}

function failure(res, error, label) {
  if (error?.code === "ACCOUNT_EXISTS" || error?.code === "ACCOUNT_LINKED" || error?.code === "USERNAME_CONFLICT" || error?.code === "STUDENT_ARCHIVED" || error?.code === "P2002") return res.status(409).json({ error: error.message || "Account conflicts with an existing record." });
  if (error?.code === "P2025") return res.status(404).json({ error: "Profile or account was not found." });
  console.error(`${label}:`, error);
  return res.status(500).json({ error: "Unable to complete account request." });
}

export function registerAccountRoutes(app, prisma, auth, requirePermission, options = {}) {
  const bcrypt = options.bcrypt || bcryptDefault;
  const sign = options.sign;
  const manageStaff = [auth, requirePermission("STAFF_MANAGE")];
  const manageStudents = [auth, requirePermission("STUDENTS_MANAGE")];

  app.post("/api/auth/renew", auth, async (req, res) => {
    if (!sign) return res.status(501).json({ error: "Session renewal is unavailable. Sign in again." });
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user.sub } });
      if (!user || user.isActive === false || (user.sessionVersion ?? 0) !== (req.user.sessionVersion ?? 0)) return res.status(401).json({ error: "Your session has expired or was revoked. Sign in again." });
      if (user.mustChangePassword) return res.status(403).json({ error: "Change your temporary password before continuing.", code: "PASSWORD_CHANGE_REQUIRED" });
      res.cookie("school_token", sign(user), COOKIE_OPTIONS);
      return res.json({ ok: true, sessionExpiresAt: Date.now() + COOKIE_OPTIONS.maxAge });
    } catch (error) { return failure(res, error, "SESSION RENEWAL ERROR"); }
  });

  app.post("/api/auth/change-password", auth, async (req, res) => {
    const currentPassword = req.body?.currentPassword;
    const newPassword = req.body?.newPassword;
    if (typeof currentPassword !== "string" || typeof newPassword !== "string" || newPassword.length < 12 || newPassword.length > 128) return res.status(400).json({ error: "Enter your current password and a new password of at least 12 characters." });
    if (currentPassword === newPassword) return res.status(400).json({ error: "Choose a new password different from your current password." });
    try {
      const user = await prisma.user.findUnique({ where: { id: req.user.sub } });
      if (!user || !(await bcrypt.compare(currentPassword, user.passwordHash))) return res.status(400).json({ error: "Current password is incorrect." });
      const changed = await prisma.$transaction(async tx => {
        const saved = await tx.user.update({ where: { id: user.id }, data: { passwordHash: await bcrypt.hash(newPassword, 12), mustChangePassword: false, sessionVersion: { increment: 1 } } });
        await tx.accountAudit.create({ data: { targetUserId: user.id, actorUserId: user.id, action: "PASSWORD_CHANGED" } });
        return saved;
      });
      if (sign) res.cookie("school_token", sign(changed), COOKIE_OPTIONS);
      else res.clearCookie("school_token", COOKIE_OPTIONS);
      return res.json({ ok: true, mustChangePassword: false, ...(sign ? {} : { signInAgain: true }) });
    } catch (error) { return failure(res, error, "PASSWORD CHANGE ERROR"); }
  });

  app.post("/api/admin/staff/:profileId/account", ...manageStaff, async (req, res) => {
    try {
      const created = await prisma.$transaction(async tx => {
        const profile = await tx.staffProfile.findUnique({ where: { id: req.params.profileId } });
        if (!profile) return null;
        if (profile.userId) throw Object.assign(new Error("This staff profile already has an account."), { code: "ACCOUNT_EXISTS" });
        const base = `staff.${namePart(profile.fullName) || namePart(profile.formerStaffId) || "member"}`;
        let username = base, suffix = 1;
        while (await tx.user.findUnique({ where: { username } })) username = `${base}.${++suffix}`;
        const password = temporaryPassword();
        const account = await tx.user.create({ data: { username, role: "STAFF", passwordHash: await bcrypt.hash(password, 12), isActive: true, mustChangePassword: true } });
        await tx.staffProfile.update({ where: { id: profile.id }, data: { userId: account.id } });
        await tx.accountAudit.create({ data: { targetUserId: account.id, actorUserId: req.user.sub, action: "ACCOUNT_CREATED", reason: `Staff portal account for profile ${profile.id}.` } });
        return { account: userPublic(account), name: profile.fullName, initialCredentials: { username, password } };
      });
      return created ? res.status(201).json(created) : res.status(404).json({ error: "Staff profile was not found." });
    } catch (error) { return failure(res, error, "STAFF ACCOUNT CREATE ERROR"); }
  });

  app.post("/api/admin/staff/:profileId/account/link", ...manageStaff, async (req, res) => {
    const userId = clean(req.body?.userId);
    if (!userId) return res.status(400).json({ error: "Choose an existing STAFF account." });
    try {
      const linked = await prisma.$transaction(async tx => {
        const [profile, account] = await Promise.all([tx.staffProfile.findUnique({ where: { id: req.params.profileId } }), tx.user.findUnique({ where: { id: userId } })]);
        if (!profile || !account) return null;
        if (account.role !== "STAFF") throw Object.assign(new Error("Only STAFF accounts can be linked."), { code: "USERNAME_CONFLICT" });
        if (profile.userId || await tx.staffProfile.findUnique({ where: { userId }, select: { id: true } })) throw Object.assign(new Error("This profile or STAFF account is already linked."), { code: "ACCOUNT_LINKED" });
        await tx.staffProfile.update({ where: { id: profile.id }, data: { userId } });
        await tx.accountAudit.create({ data: { targetUserId: userId, actorUserId: req.user.sub, action: "ACCOUNT_LINKED", reason: `Linked staff profile ${profile.id}.` } });
        return { linked: true, account: userPublic(account) };
      });
      return linked ? res.json(linked) : res.status(404).json({ error: "Staff profile or account was not found." });
    } catch (error) { return failure(res, error, "STAFF ACCOUNT LINK ERROR"); }
  });

  app.post("/api/admin/students/:studentId/account", ...manageStudents, async (req, res) => {
    try {
      const result = await prisma.$transaction(async tx => {
        const student = await tx.student.findUnique({ where: { id: req.params.studentId } });
        if (!student) return null;
        if (student.status === "INACTIVE") throw Object.assign(new Error("Inactive or archived student profiles cannot receive portal accounts."), { code: "STUDENT_ARCHIVED" });
        const result = await provisionStudentPortalAccount(tx, student, req.user.sub, bcrypt);
        return { ...result, studentId: student.studentId, name: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" ") };
      });
      return result ? res.status(result.credentials ? 201 : 200).json({ account: result.account, initialCredentials: result.credentials, linked: result.linked }) : res.status(404).json({ error: "Student was not found." });
    } catch (error) { return failure(res, error, "STUDENT ACCOUNT CREATE ERROR"); }
  });

  app.post("/api/admin/students/:studentId/account/link", ...manageStudents, async (req, res) => {
    const userId = clean(req.body?.userId);
    if (!userId) return res.status(400).json({ error: "Choose an existing STUDENT account." });
    try {
      const linked = await prisma.$transaction(async tx => {
        const [student, user] = await Promise.all([tx.student.findUnique({ where: { id: req.params.studentId } }), tx.user.findUnique({ where: { id: userId } })]);
        if (!student || !user) return null;
        if (student.status === "INACTIVE") throw Object.assign(new Error("Inactive or archived student profiles cannot be linked to a portal account."), { code: "STUDENT_ARCHIVED" });
        if (student.userId) throw Object.assign(new Error("This student already has a portal account."), { code: "ACCOUNT_EXISTS" });
        if (user.role !== "STUDENT" || (user.username && user.username !== student.studentId)) throw Object.assign(new Error("The existing account must be a STUDENT account using this permanent Student ID."), { code: "USERNAME_CONFLICT" });
        const other = await tx.student.findUnique({ where: { userId }, select: { id: true } });
        if (other && other.id !== student.id) throw Object.assign(new Error("This account is already linked to another student."), { code: "ACCOUNT_LINKED" });
        await tx.user.update({ where: { id: user.id }, data: { username: student.studentId } });
        await tx.student.update({ where: { id: student.id }, data: { userId: user.id } });
        await tx.accountAudit.create({ data: { targetUserId: user.id, actorUserId: req.user.sub, action: "ACCOUNT_LINKED", reason: `Linked student record ${student.studentId}.` } });
        return { linked: true, account: userPublic({ ...user, username: student.studentId }) };
      });
      return linked ? res.json(linked) : res.status(404).json({ error: "Student or account was not found." });
    } catch (error) { return failure(res, error, "STUDENT ACCOUNT LINK ERROR"); }
  });

  app.post("/api/admin/students/accounts/provision-class", ...manageStudents, async (req, res) => {
    const classId = clean(req.body?.classId), sessionId = clean(req.body?.sessionId);
    if (!classId || !sessionId) return res.status(400).json({ error: "Choose a class and academic session." });
    try {
      const result = await prisma.$transaction(async tx => {
        const enrollments = await tx.enrollment.findMany({ where: { classId, sessionId, status: "ENROLLED" }, include: { student: true }, orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }] });
        if (!enrollments.length) return { notFound: true };
        const credentials = [], alreadyHadAccount = [];
        for (const enrollment of enrollments) {
          const student = enrollment.student;
          if (student.status === "INACTIVE") { alreadyHadAccount.push(student.studentId); continue; }
          if (student.userId) { alreadyHadAccount.push(student.studentId); continue; }
          const created = await provisionStudentPortalAccount(tx, student, req.user.sub, bcrypt);
          if (created.credentials) credentials.push({ studentId: student.studentId, name: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" "), ...created.credentials });
          else alreadyHadAccount.push(student.studentId);
        }
        return { credentials, alreadyHadAccount, classId, sessionId };
      });
      return result.notFound ? res.status(404).json({ error: "No enrolled students were found in that class and session." }) : res.status(201).json(result);
    } catch (error) { return failure(res, error, "STUDENT CLASS ACCOUNT PROVISION ERROR"); }
  });

  for (const [kind, basePath, permission, profileModel, profileParam] of [
    ["staff", "/api/admin/staff/:profileId/account", manageStaff, "staffProfile", "profileId"],
    ["student", "/api/admin/students/:studentId/account", manageStudents, "student", "studentId"]
  ]) {
    const profileWhere = req => ({ id: req.params[profileParam] });
    app.post(`${basePath}/reset-password`, ...permission, async (req, res) => {
      try {
        const result = await prisma.$transaction(async tx => {
          const profile = await tx[profileModel].findUnique({ where: profileWhere(req) });
          if (!profile) return { missing: true };
          if (!profile.userId) return { noAccount: true };
          const password = temporaryPassword();
          const user = await tx.user.update({ where: { id: profile.userId }, data: { passwordHash: await bcrypt.hash(password, 12), mustChangePassword: true, sessionVersion: { increment: 1 } } });
          await tx.accountAudit.create({ data: { targetUserId: user.id, actorUserId: req.user.sub, action: "PASSWORD_RESET" } });
          return { account: userPublic(user), name: profileModel === "student" ? profile.studentId : profile.fullName, initialCredentials: { username: user.username || user.email, password } };
        });
        if (result.missing) return res.status(404).json({ error: "Profile was not found." });
        if (result.noAccount) return res.status(409).json({ error: "Create or link an account before resetting its password." });
        return res.json(result);
      } catch (error) { return failure(res, error, `${kind.toUpperCase()} PASSWORD RESET ERROR`); }
    });
    for (const [action, isActive, auditAction] of [["activate", true, "ACTIVATED"], ["deactivate", false, "DEACTIVATED"]]) {
      app.post(`${basePath}/${action}`, ...permission, async (req, res) => {
        try {
          const result = await prisma.$transaction(async tx => {
            const profile = await tx[profileModel].findUnique({ where: profileWhere(req) });
            if (!profile) return { missing: true };
            if (!profile.userId) return { noAccount: true };
            const user = await tx.user.update({ where: { id: profile.userId }, data: { isActive, sessionVersion: { increment: 1 } } });
            await tx.accountAudit.create({ data: { targetUserId: user.id, actorUserId: req.user.sub, action: auditAction } });
            return { account: userPublic(user) };
          });
          if (result.missing) return res.status(404).json({ error: "Profile was not found." });
          if (result.noAccount) return res.status(409).json({ error: "This profile has no portal account." });
          return res.json(result);
        } catch (error) { return failure(res, error, `${kind.toUpperCase()} ACCOUNT STATUS ERROR`); }
      });
    }
  }
}
