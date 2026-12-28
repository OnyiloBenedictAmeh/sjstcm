import { PrismaClient } from "@prisma/client";
import { armForStudentId, buildArmBackfillPreview } from "../server/technical-college-arms.js";

const args = process.argv.slice(2);
const apply = args.includes("--apply");
const allowNonlocal = args.includes("--allow-nonlocal");
const actorIndex = args.indexOf("--actor-id");
const actorId = actorIndex >= 0 ? args[actorIndex + 1] : null;
if (args.some((arg, index) => arg.startsWith("--") && !["--apply", "--actor-id", "--allow-nonlocal"].includes(arg)) || actorIndex >= 0 && (!actorId || actorId.startsWith("--"))) {
  throw new Error("Usage: node scripts/allocate-technical-college-arms.mjs [--allow-nonlocal] [--apply --actor-id ADMIN_USER_ID]");
}
if (apply && !actorId) throw new Error("--apply requires --actor-id for the required audit records.");

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("Set DATABASE_URL to a local database before running this command.");
const parsedUrl = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) && !allowNonlocal) {
  throw new Error("Refusing to connect: use --allow-nonlocal only after the target database is explicitly approved.");
}

const studentIds = Array.from({ length: 108 }, (_, index) => `SJSTCM/${String(index + 73).padStart(4, "0")}`);
const prisma = new PrismaClient({ datasourceUrl: databaseUrl });

async function loadState(client) {
  const [targetSessions, currentSessions, students] = await Promise.all([
    client.session.findMany({ where: { name: "2026/2027" }, select: { id: true, name: true, isCurrent: true } }),
    client.session.findMany({ where: { isCurrent: true }, select: { id: true, name: true, isCurrent: true } }),
    client.student.findMany({ where: { studentId: { in: studentIds } }, select: {
      id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true,
      enrollments: { include: { class: { select: { name: true } }, session: { select: { name: true, isCurrent: true } } } }
    } })
  ]);
  const rows = students.flatMap(student => student.enrollments.map(enrollment => ({
    id: enrollment.id,
    studentRecordId: student.id,
    studentStatus: student.status,
    status: enrollment.status,
    arm: enrollment.arm ?? null,
    student: { studentId: student.studentId, firstName: student.firstName, middleName: student.middleName, lastName: student.lastName },
    class: enrollment.class,
    session: enrollment.session
  })));
  const preview = buildArmBackfillPreview(rows, { knownStudentIds: students.map(student => student.studentId) });
  if (targetSessions.length !== 1 || !targetSessions[0].isCurrent || currentSessions.length !== 1 || currentSessions[0].id !== targetSessions[0]?.id) {
    preview.complete = false;
    preview.issues.unshift({ issue: "TARGET_SESSION_MISSING_OR_NOT_SOLE_CURRENT", targetSessionMatches: targetSessions.length, currentSessions: currentSessions.map(session => session.name) });
  }
  return { preview, targetSession: targetSessions[0] || null, students };
}

try {
  if (!apply) {
    const result = await loadState(prisma);
    console.log(JSON.stringify({ ...result.preview, targetSession: result.targetSession, studentRecordsFound: result.students.length, writePerformed: false }, null, 2));
    if (!result.preview.complete) process.exitCode = 2;
  } else {
    const actor = await prisma.user.findUnique({ where: { id: actorId }, select: { id: true, role: true, isActive: true } });
    if (!actor || actor.role !== "ADMIN" || !actor.isActive) throw new Error("The audit actor must be an active ADMIN user in this local database.");
    const result = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT pg_advisory_xact_lock(806274115)`;
      const state = await loadState(tx);
      if (!state.preview.complete) {
        const error = new Error("Allocation refused because reconciliation did not pass.");
        error.preview = state.preview;
        throw error;
      }
      const byStudentId = new Map(state.preview.rows.map(row => [row.studentId, row]));
      const assigned = [];
      for (const studentId of studentIds) {
        const row = byStudentId.get(studentId);
        const targetArm = armForStudentId(studentId)?.arm ?? null;
        if (targetArm == null || row.existingArm === targetArm) continue;
        await tx.enrollment.update({ where: { id: row.id }, data: { arm: targetArm } });
        await tx.enrollmentArmAudit.create({ data: {
          enrollmentId: row.id,
          previousArm: row.existingArm,
          newArm: targetArm,
          actorUserId: actor.id,
          reason: `Approved 2026/2027 Technical College allocation for ${studentId}.`
        } });
        assigned.push({ studentId, arm: targetArm });
      }
      return { preview: state.preview, assigned };
    }, { isolationLevel: "Serializable" });
    console.log(JSON.stringify({ ...result.preview, assignedCount: result.assigned.length, auditRecordsCreated: result.assigned.length, writePerformed: true }, null, 2));
  }
} catch (error) {
  if (error.preview) console.error(JSON.stringify({ complete: false, issues: error.preview.issues, writePerformed: false }, null, 2));
  throw error;
} finally {
  await prisma.$disconnect();
}
