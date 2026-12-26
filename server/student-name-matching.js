export const normalizeStudentNamePart = value => (typeof value === "string" ? value : "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
// JSON encoding keeps the component boundaries unambiguous without placing a
// PostgreSQL-invalid zero byte in the advisory-lock parameter.
export const normalizeStudentName = student => JSON.stringify([student?.firstName, student?.middleName, student?.lastName].map(normalizeStudentNamePart));
export const studentNameContainsNullByte = student => [student?.firstName, student?.middleName, student?.lastName].some(value => typeof value === "string" && value.includes("\u0000"));
export const findExactStudentNameMatches = (students, candidate) => {
  const key = normalizeStudentName(candidate);
  if (!normalizeStudentNamePart(candidate?.firstName) || !normalizeStudentNamePart(candidate?.lastName)) return [];
  return students.filter(student => normalizeStudentName(student) === key);
};
export const duplicateOverrideIsRecorded = (matches, reason) => !matches.length || (typeof reason === "string" && reason.trim().length >= 4 && reason.trim().length <= 1000);

export async function lockAndFindStudentNameMatches(tx, candidate) {
  const key = normalizeStudentName(candidate);
  await tx.$queryRaw`SELECT (pg_advisory_xact_lock(hashtextextended(${key}, 0)) IS NULL)::int AS "locked"`;
  const students = await tx.student.findMany({ select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, dateOfBirth: true, status: true, createdAt: true, enrollments: { include: { class: { select: { name: true } }, session: { select: { name: true } } }, orderBy: { createdAt: "desc" } } } });
  return findExactStudentNameMatches(students, candidate);
}
