import { randomUUID } from "node:crypto";

const clean = value => typeof value === "string" ? value.trim() : "";
const normalize = value => clean(value).replace(/\s+/g, " ").toLocaleLowerCase("en");
const sameName = (a, b) => [a.firstName, a.middleName, a.lastName].map(normalize).every((value, index) => value === [b.firstName, b.middleName, b.lastName].map(normalize)[index]);

export function registerStudentArchiveRoutes(app, prisma, auth, requirePermission) {
  const requireAdminManage = (req, res, next) => {
    if (req.user?.role !== "ADMIN") return res.status(403).json({ error: "Only an authorized Admin can archive or restore a duplicate student profile." });
    return requirePermission("STUDENTS_MANAGE")(req, res, next);
  };
  const manage = [auth, requireAdminManage];
  app.get("/api/admin/students/:id/archive/audit", ...manage, async (req, res) => {
    try {
      const entries = await prisma.$queryRaw`SELECT "actorUserId", "action", "reason", "before", "after", "createdAt" FROM "StudentArchiveAudit" WHERE "studentId" = ${req.params.id} ORDER BY "createdAt" ASC`;
      return res.json(entries);
    } catch (error) { console.error("STUDENT ARCHIVE AUDIT READ ERROR:", error); return res.status(500).json({ error: "Unable to load duplicate archive history." }); }
  });
  app.post("/api/admin/students/:id/archive", ...manage, async (req, res) => {
    const canonicalPermanentId = clean(req.body?.canonicalPermanentId), reason = clean(req.body?.reason);
    if (reason.length < 4 || reason.length > 1000 || !canonicalPermanentId || req.body?.confirm !== true) return res.status(400).json({ error: "Confirm the duplicate archive, identify the canonical permanent ID and provide a reason (4–1000 characters)." });
    try {
      const [duplicate, canonical] = await Promise.all([
        prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true, userId: true, user: { select: { isActive: true } } } }),
        prisma.student.findUnique({ where: { studentId: canonicalPermanentId }, select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true } })
      ]);
      if (!duplicate || !canonical) return res.status(404).json({ error: "Student profile not found." });
      if (duplicate.id === canonical.id || !sameName(duplicate, canonical)) return res.status(409).json({ error: "The selected canonical profile must be a different profile with the same normalized full name." });
      const active = await prisma.$queryRaw`SELECT "id", "canonicalStudentId", "restoredAt" FROM "StudentArchive" WHERE "studentId" = ${duplicate.id} LIMIT 1`;
      if (active.length && !active[0].restoredAt) {
        if (active[0].canonicalStudentId !== canonical.id) return res.status(409).json({ error: "This profile is already archived against a different canonical profile." });
        return res.json({ archived: true, replay: true, studentId: duplicate.studentId });
      }
      const before = { status: duplicate.status, accountActive: duplicate.user?.isActive ?? null, canonicalStudentId: canonical.studentId };
      const after = { status: "INACTIVE", accountActive: false, archived: true, canonicalStudentId: canonical.studentId };
      await prisma.$transaction(async tx => {
        await tx.student.update({ where: { id: duplicate.id }, data: { status: "INACTIVE" } });
        if (duplicate.userId) await tx.user.update({ where: { id: duplicate.userId }, data: { isActive: false, sessionVersion: { increment: 1 } } });
        if (active.length) {
          await tx.$executeRaw`UPDATE "StudentArchive" SET "canonicalStudentId" = ${canonical.id}, "reason" = ${reason}, "priorStatus" = ${duplicate.status}::"StudentStatus", "priorAccountActive" = ${duplicate.user?.isActive ?? false}, "archivedAt" = CURRENT_TIMESTAMP, "archivedByUserId" = ${req.user.sub}, "restoredAt" = NULL, "restoredByUserId" = NULL, "restoreReason" = NULL WHERE "studentId" = ${duplicate.id}`;
        } else {
          await tx.$executeRaw`INSERT INTO "StudentArchive" ("id", "studentId", "canonicalStudentId", "reason", "priorStatus", "priorAccountActive", "archivedByUserId") VALUES (${randomUUID()}, ${duplicate.id}, ${canonical.id}, ${reason}, ${duplicate.status}::"StudentStatus", ${duplicate.user?.isActive ?? false}, ${req.user.sub})`;
        }
        await tx.$executeRaw`INSERT INTO "StudentArchiveAudit" ("id", "studentId", "actorUserId", "action", "reason", "before", "after") VALUES (${randomUUID()}, ${duplicate.id}, ${req.user.sub}, 'ARCHIVED', ${reason}, ${JSON.stringify(before)}::jsonb, ${JSON.stringify(after)}::jsonb)`;
      }, { isolationLevel: "Serializable" });
      return res.json({ archived: true, studentId: duplicate.studentId, canonicalStudentId: canonical.studentId });
    } catch (error) {
      console.error("STUDENT ARCHIVE ERROR:", error);
      return res.status(error?.code === "P2034" ? 409 : 500).json({ error: error?.code === "P2034" ? "The profile changed concurrently. Refresh and review before retrying." : "Unable to archive this duplicate profile." });
    }
  });

  app.post("/api/admin/students/:id/archive/restore", ...manage, async (req, res) => {
    const reason = clean(req.body?.reason);
    if (reason.length < 4 || reason.length > 1000 || req.body?.confirm !== true) return res.status(400).json({ error: "Confirm restoration and provide a reason (4–1000 characters)." });
    try {
      const rows = await prisma.$queryRaw`SELECT "id", "priorStatus", "priorAccountActive", "restoredAt" FROM "StudentArchive" WHERE "studentId" = ${req.params.id} LIMIT 1`;
      if (!rows.length || rows[0].restoredAt) return res.status(409).json({ error: "This student profile has no active archive to reverse." });
      const row = rows[0], student = await prisma.student.findUnique({ where: { id: req.params.id }, select: { id: true, studentId: true, status: true, userId: true, user: { select: { isActive: true } } } });
      if (!student) return res.status(404).json({ error: "Student profile not found." });
      const before = { status: student.status, accountActive: student.user?.isActive ?? null, archived: true };
      const after = { status: row.priorStatus, accountActive: row.priorAccountActive, archived: false };
      await prisma.$transaction(async tx => {
        await tx.student.update({ where: { id: student.id }, data: { status: row.priorStatus } });
        if (student.userId) await tx.user.update({ where: { id: student.userId }, data: { isActive: row.priorAccountActive, sessionVersion: { increment: 1 } } });
        await tx.$executeRaw`UPDATE "StudentArchive" SET "restoredAt" = CURRENT_TIMESTAMP, "restoredByUserId" = ${req.user.sub}, "restoreReason" = ${reason} WHERE "studentId" = ${student.id}`;
        await tx.$executeRaw`INSERT INTO "StudentArchiveAudit" ("id", "studentId", "actorUserId", "action", "reason", "before", "after") VALUES (${randomUUID()}, ${student.id}, ${req.user.sub}, 'RESTORED', ${reason}, ${JSON.stringify(before)}::jsonb, ${JSON.stringify(after)}::jsonb)`;
      }, { isolationLevel: "Serializable" });
      return res.json({ archived: false, studentId: student.studentId, status: row.priorStatus });
    } catch (error) {
      console.error("STUDENT ARCHIVE RESTORE ERROR:", error);
      return res.status(error?.code === "P2034" ? 409 : 500).json({ error: "Unable to restore this student profile." });
    }
  });
}
