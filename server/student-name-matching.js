export const normalizeStudentNamePart = value => (typeof value === "string" ? value : "").trim().replace(/\s+/g, " ").toLocaleLowerCase("en");
export const normalizeStudentName = student => [student?.firstName, student?.middleName, student?.lastName].map(normalizeStudentNamePart).join("\u0000");
export const findExactStudentNameMatches = (students, candidate) => {
  const key = normalizeStudentName(candidate);
  if (!normalizeStudentNamePart(candidate?.firstName) || !normalizeStudentNamePart(candidate?.lastName)) return [];
  return students.filter(student => normalizeStudentName(student) === key);
};
export const duplicateOverrideIsRecorded = (matches, reason) => !matches.length || (typeof reason === "string" && reason.trim().length >= 4 && reason.trim().length <= 1000);
