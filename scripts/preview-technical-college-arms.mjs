import { PrismaClient } from "@prisma/client";
import { buildArmBackfillPreview } from "../server/technical-college-arms.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("Set DATABASE_URL to a local database before running this read-only preview.");
const parsedUrl = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "::1"].includes(parsedUrl.hostname) && !process.argv.includes("--allow-nonlocal")) throw new Error("Refusing to connect: use --allow-nonlocal only after the target database is explicitly approved.");
const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
try {
  const ids = Array.from({ length: 108 }, (_, index) => `SJSTCM/${String(index + 73).padStart(4, "0")}`);
  const sessions = await prisma.$queryRaw`SELECT "id", "name", "isCurrent" FROM "Session" WHERE "name" = '2026/2027'`;
  const currentSessions = await prisma.$queryRaw`SELECT "id", "name", "isCurrent" FROM "Session" WHERE "isCurrent" = true`;
  let armColumnPresent = true;
  try { await prisma.$queryRaw`SELECT "arm" FROM "Enrollment" LIMIT 0`; }
  catch { armColumnPresent = false; }
  const rows = armColumnPresent
    ? await prisma.$queryRaw`SELECT s."id" AS "studentRecordId", s."studentId" AS "permanentId", s."firstName", s."middleName", s."lastName", s."status" AS "studentStatus", e."id" AS "enrollmentId", e."status", e."arm", c."name" AS "className", se."name" AS "sessionName", se."isCurrent" AS "sessionIsCurrent" FROM "Student" s LEFT JOIN "Enrollment" e ON e."studentId" = s."id" LEFT JOIN "Class" c ON c."id" = e."classId" LEFT JOIN "Session" se ON se."id" = e."sessionId" WHERE s."studentId" >= 'SJSTCM/0073' AND s."studentId" <= 'SJSTCM/0180' ORDER BY s."studentId", se."name"`
    : await prisma.$queryRaw`SELECT s."id" AS "studentRecordId", s."studentId" AS "permanentId", s."firstName", s."middleName", s."lastName", s."status" AS "studentStatus", e."id" AS "enrollmentId", e."status", NULL::text AS "arm", c."name" AS "className", se."name" AS "sessionName", se."isCurrent" AS "sessionIsCurrent" FROM "Student" s LEFT JOIN "Enrollment" e ON e."studentId" = s."id" LEFT JOIN "Class" c ON c."id" = e."classId" LEFT JOIN "Session" se ON se."id" = e."sessionId" WHERE s."studentId" >= 'SJSTCM/0073' AND s."studentId" <= 'SJSTCM/0180' ORDER BY s."studentId", se."name"`;
  const studentRows = rows.filter(row => row.studentRecordId);
  const records = rows.filter(row => row.enrollmentId).map(row => ({
    id: row.enrollmentId,
    studentRecordId: row.studentRecordId,
    studentStatus: row.studentStatus,
    status: row.status,
    arm: row.arm ?? null,
    student: { studentId: row.permanentId, firstName: row.firstName, middleName: row.middleName, lastName: row.lastName },
    class: { name: row.className },
    session: { name: row.sessionName, isCurrent: row.sessionIsCurrent }
  }));
  const preview = buildArmBackfillPreview(records, { knownStudentIds: studentRows.map(row => row.permanentId) });
  if (sessions.length !== 1 || !sessions[0].isCurrent || currentSessions.length !== 1 || currentSessions[0].id !== sessions[0]?.id) {
    preview.complete = false;
    preview.issues.unshift({ issue: "TARGET_SESSION_MISSING_OR_NOT_SOLE_CURRENT", targetSessionMatches: sessions.length, currentSessions: currentSessions.map(session => session.name) });
  }
  console.log(JSON.stringify({ ...preview, targetSession: sessions[0] || null, studentRecordsFound: studentRows.length, armColumnPresent, writePerformed: false }, null, 2));
  if (!preview.complete) process.exitCode = 2;
} finally {
  await prisma.$disconnect();
}
