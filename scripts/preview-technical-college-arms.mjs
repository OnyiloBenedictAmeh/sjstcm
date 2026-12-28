import { PrismaClient } from "@prisma/client";
import { buildArmBackfillPreview } from "../server/technical-college-arms.js";

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error("Set DATABASE_URL to a local test database before running this read-only preview.");
const parsed = new URL(databaseUrl);
if (!["localhost", "127.0.0.1", "::1"].includes(parsed.hostname)) throw new Error("Refusing to connect: the arm preview is restricted to a local database host.");
const prisma = new PrismaClient({ datasourceUrl: databaseUrl });
try {
  let armColumn = false;
  try {
    await prisma.$queryRaw`SELECT "arm" FROM "Enrollment" LIMIT 0`;
    armColumn = true;
  } catch { /* The additive migration may not have been applied locally yet. */ }
  const rows = armColumn
    ? await prisma.$queryRaw`SELECT e."id", e."studentId" AS "studentRecordId", e."classId", e."sessionId", e."status", e."arm", s."studentId" AS "permanentId", s."firstName", s."middleName", s."lastName", c."name" AS "className", se."name" AS "sessionName", se."isCurrent" AS "sessionIsCurrent" FROM "Enrollment" e JOIN "Student" s ON s."id" = e."studentId" JOIN "Class" c ON c."id" = e."classId" JOIN "Session" se ON se."id" = e."sessionId" WHERE s."studentId" >= 'SJSTCM/0073' AND s."studentId" <= 'SJSTCM/0180' ORDER BY s."studentId", c."name"`
    : await prisma.$queryRaw`SELECT e."id", e."studentId" AS "studentRecordId", e."classId", e."sessionId", e."status", s."studentId" AS "permanentId", s."firstName", s."middleName", s."lastName", c."name" AS "className", se."name" AS "sessionName", se."isCurrent" AS "sessionIsCurrent" FROM "Enrollment" e JOIN "Student" s ON s."id" = e."studentId" JOIN "Class" c ON c."id" = e."classId" JOIN "Session" se ON se."id" = e."sessionId" WHERE s."studentId" >= 'SJSTCM/0073' AND s."studentId" <= 'SJSTCM/0180' ORDER BY s."studentId", c."name"`;  const preview = buildArmBackfillPreview(rows.map(row => ({
    id: row.id,
    studentRecordId: row.studentRecordId,
    status: row.status,
    arm: armColumn ? row.arm ?? null : null,
    student: { studentId: row.permanentId, firstName: row.firstName, middleName: row.middleName, lastName: row.lastName },
    class: { name: row.className },
    session: { name: row.sessionName }
  })));
  console.log(JSON.stringify({ ...preview, existingArmColumnPresent: armColumn, writePerformed: false }, null, 2));
  if (!preview.complete) process.exitCode = 2;
} finally {
  await prisma.$disconnect();
}
