const ENROLLMENT_STATUSES = new Set(["ENROLLED", "PROMOTED", "COMPLETED", "WITHDRAWN"]);

export function studentEnrollmentFilters(query = {}) {
  const where = {
    ...(query.classId ? { classId: String(query.classId) } : {}),
    ...(query.sessionId ? { sessionId: String(query.sessionId) } : {}),
    ...(["A", "B"].includes(String(query.arm || "").toUpperCase()) ? { arm: String(query.arm).toUpperCase() } : {}),
    ...(ENROLLMENT_STATUSES.has(query.enrollmentStatus) ? { status: query.enrollmentStatus } : {})
  };
  if (query.departmentId === "pending") Object.assign(where, { class: { name: { in: ["TC1", "TC 1"] } }, departmentAssignments: { none: { term: "FIRST" } } });
  else if (query.departmentId) where.departmentAssignments = { some: { term: "FIRST", departmentId: String(query.departmentId) } };
  return where;
}

function placement(student) {
  const enrollment = student.enrollments?.[0];
  const className = enrollment?.class?.name || "";
  const technical = /^TC[123]$/i.test(className.replace(/\s+/g, ""));
  return {
    department: technical ? enrollment.departmentAssignments?.[0]?.department?.name || "Department Pending" : "Other classes",
    arm: enrollment?.arm || "",
    className
  };
}

export function sortStudentsByDepartment(students) {
  return [...students].sort((left, right) => {
    const a = placement(left), b = placement(right);
    return a.department.localeCompare(b.department)
      || a.className.localeCompare(b.className, undefined, { numeric: true })
      || String(left.lastName || "").localeCompare(String(right.lastName || ""))
      || String(left.firstName || "").localeCompare(String(right.firstName || ""))
      || String(left.studentId || "").localeCompare(String(right.studentId || ""));
  });
}
