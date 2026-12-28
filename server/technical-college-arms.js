const ALLOCATIONS = Object.freeze([
  { className: "TC1", first: 73, last: 92, arm: "A" },
  { className: "TC1", first: 93, last: 113, arm: "B" },
  { className: "TC2", first: 114, last: 131, arm: "A" },
  { className: "TC2", first: 132, last: 153, arm: "B" },
  { className: "TC3", first: 154, last: 180, arm: null }
]);
const DEPARTMENT_ARMS = Object.freeze({
  "CARPENTRY DEPARTMENT": "A", "PLUMBING DEPARTMENT": "A", "BUILDING DEPARTMENT": "A", "FASHION DESIGN DEPARTMENT": "A",
  "COMPUTER DEPARTMENT": "B", "ELECTRICAL DEPARTMENT": "B", "MOTOR DEPARTMENT": "B", "WELDING DEPARTMENT": "B"
});

export function technicalClassKey(value) {
  const compact = String(value || "").replace(/\s+/g, "").toUpperCase();
  const normalized = compact.replace(/^TECHNICALCOLLEGE/, "");
  if (/^[123]$/.test(normalized)) return `TC${normalized}`;
  const match = /^TC[123]$/.exec(normalized);
  return match?.[0] || null;
}

export function armForStudentId(studentId) {
  const match = /^SJSTCM\/(\d{4})$/.exec(String(studentId || "").trim().toUpperCase());
  if (!match) return null;
  const number = Number(match[1]);
  return ALLOCATIONS.find(range => number >= range.first && number <= range.last) || null;
}

export function validateEnrollmentArm(className, arm) {
  const classKey = technicalClassKey(className);
  if (!classKey) return arm == null ? null : "Arms can only be assigned to TC1 or TC2 enrollments.";
  if (classKey === "TC3") return arm == null ? null : "TC3 is a merged class and cannot have an arm.";
  return arm == null || arm === "A" || arm === "B" ? null : "Choose Arm A or Arm B.";
}

export function armForDepartment(departmentName) {
  return DEPARTMENT_ARMS[String(departmentName || "").trim().toUpperCase()] || null;
}

export function resolveEnrollmentDepartmentArm(assignments = []) {
  const names = assignments.map(item => typeof item === "string" ? item : item?.department?.name ?? item?.departmentName ?? "").filter(Boolean);
  if (!names.length) return { arm: null, error: "A Technical College department assignment is required before assigning an arm." };
  const mapped = names.map(name => armForDepartment(name));
  if (mapped.some(arm => arm == null)) return { arm: null, error: "An assigned department is missing or is not one of the approved Technical College departments." };
  if (new Set(mapped).size !== 1) return { arm: null, error: "The enrollment has department assignments in both arm groups. Resolve the department conflict first." };
  return { arm: mapped[0], error: null };
}

export function buildArmBackfillPreview(records, { sessionName = "2026/2027", knownStudentIds = null } = {}) {
  const byId = new Map();
  const knownStudents = knownStudentIds == null ? null : new Set(knownStudentIds.map(value => String(value).toUpperCase()));
  for (const row of records || []) {
    const key = String(row.student?.studentId || row.studentId || "").toUpperCase();
    if (!byId.has(key)) byId.set(key, []);
    byId.get(key).push(row);
  }
  const expected = [];
  for (const range of ALLOCATIONS) for (let id = range.first; id <= range.last; id++) {
    const studentId = `SJSTCM/${String(id).padStart(4, "0")}`;
    const allMatches = byId.get(studentId) || [];
    const matches = allMatches.filter(row => (row.session?.name || row.sessionName) === sessionName);
    const enrollment = matches.length === 1 ? matches[0] : (!matches.length && allMatches.length === 1 ? allMatches[0] : null);
    const row = enrollment && {
      studentId,
      name: [enrollment.student?.firstName, enrollment.student?.middleName, enrollment.student?.lastName].filter(Boolean).join(" "),
      class: enrollment.class?.name || enrollment.className || null,
      session: enrollment.session?.name || enrollment.sessionName || null,
      sessionIsCurrent: enrollment.session?.isCurrent ?? enrollment.sessionIsCurrent ?? false,
      proposedArm: range.arm,
      existingArm: enrollment.arm ?? null
    };
    expected.push({ studentId, range, matches, allMatches, enrollment, row });
  }
  const issues = [];
  for (const item of expected) {
    const studentExists = knownStudents == null || knownStudents.has(item.studentId);
    if (!studentExists) issues.push({ studentId: item.studentId, issue: "MISSING_STUDENT" });
    else if (!item.matches.length && item.allMatches.length) issues.push({ studentId: item.studentId, issue: "WRONG_SESSION", actual: item.allMatches.map(row => row.session?.name || row.sessionName) });
    else if (!item.matches.length) issues.push({ studentId: item.studentId, issue: "MISSING_ENROLLMENT" });
    const studentRecords = new Set(item.allMatches.map(row => row.student?.id || row.studentRecordId).filter(Boolean));
    if (studentRecords.size > 1) issues.push({ studentId: item.studentId, issue: "DUPLICATE_STUDENT_ID", count: studentRecords.size });
    if (item.matches.length > 1) issues.push({ studentId: item.studentId, issue: "DUPLICATE_ENROLLMENT", count: item.matches.length });
    const row = item.row;
    if (row && technicalClassKey(row.class) !== item.range.className) issues.push({ studentId: item.studentId, issue: "WRONG_CLASS", actual: row.class, expected: item.range.className });
    if (row && !row.sessionIsCurrent) issues.push({ studentId: item.studentId, issue: "SESSION_NOT_CURRENT", session: row.session });
    if (row && item.enrollment.studentStatus && item.enrollment.studentStatus !== "ACTIVE") issues.push({ studentId: item.studentId, issue: "INACTIVE_STUDENT", actual: item.enrollment.studentStatus });
    if (row && !["ENROLLED", "PROMOTED"].includes(item.enrollment.status)) issues.push({ studentId: item.studentId, issue: "INACTIVE_ENROLLMENT", actual: item.enrollment.status });
    if (row && row.existingArm != null && row.existingArm !== item.range.arm) issues.push({ studentId: item.studentId, issue: "EXISTING_ARM_CONFLICT", actual: row.existingArm, proposed: item.range.arm });
  }
  const rows = expected.map(item => item.row).filter(Boolean);
  const counts = { TC1: { A: 0, B: 0 }, TC2: { A: 0, B: 0 }, TC3: { merged: 0 } };
  for (const row of rows) {
    const className = technicalClassKey(row.class);
    if (className === "TC3") counts.TC3.merged++;
    else if (counts[className]) counts[className][row.proposedArm]++;
  }
  return { session: sessionName, expectedTotal: 108, returnedRows: rows.length, complete: expected.length === 108 && rows.length === 108 && issues.length === 0, counts, issues, rows };
}
