const HISTORIC_ID_PATTERN = /^SJSTC(?:M)?\/(\d+)$/i;

/** Serialize ID allocation and new Student inserts through the existing table. */
export async function lockStudentIdSequence(tx) {
  if (typeof tx?.$executeRaw !== "function" || typeof tx?.student?.findMany !== "function") {
    throw new TypeError("A PostgreSQL transaction client is required to assign a permanent Student ID.");
  }
  await tx.$executeRaw`LOCK TABLE "Student" IN SHARE ROW EXCLUSIVE MODE`;
}

/** Assign the next permanent ID while serializing all new Student inserts. */
export async function assignNextStudentId(tx) {
  await lockStudentIdSequence(tx);
  const rows = await tx.student.findMany({ select: { studentId: true } });
  const used = new Set(rows.map(row => row.studentId));
  let next = rows.reduce((maximum, row) => {
    const match = HISTORIC_ID_PATTERN.exec(row.studentId || "");
    return match ? Math.max(maximum, Number(match[1])) : maximum;
  }, 0) + 1;

  let candidate;
  do {
    candidate = `SJSTCM/${String(next).padStart(4, "0")}`;
    next++;
  } while (used.has(candidate));
  return candidate;
}
