import { SCHOOL_DEPARTMENTS } from "./school-departments.js";

export const ACADEMIC_TERMS = Object.freeze(["FIRST", "SECOND", "THIRD"]);
export const isTechnicalClass = name => /^TC[123]$/i.test(String(name || "").replace(/\s+/g, ""));
export const isTc1Class = name => /^TC1$/i.test(String(name || "").replace(/\s+/g, ""));

export function departmentAssignmentError({ className, term, departmentId }) {
  if (!ACADEMIC_TERMS.includes(term)) return "Choose a valid academic term.";
  if (!isTechnicalClass(className)) return departmentId ? "Departments can only be assigned to TC enrollments." : null;
  if (!departmentId && !(isTc1Class(className) && term === "FIRST")) return "Choose a department for this Technical College class and term.";
  return null;
}

export async function saveEnrollmentDepartment(tx, { enrollmentId, term, departmentId, actorUserId, reason = "" }) {
  if (!departmentId) return null;
  const existing = await tx.studentDepartmentAssignment.findUnique({ where: { enrollmentId_term: { enrollmentId, term } } });
  if (!existing) return tx.studentDepartmentAssignment.create({ data: { enrollmentId, term, departmentId, assignedByUserId: actorUserId, reason: reason || null } });
  if (existing.departmentId === departmentId) return existing;
  if (reason.trim().length < 4 || reason.length > 1000) throw Object.assign(new Error("A reason between 4 and 1000 characters is required when changing an assigned department."), { code: "DEPARTMENT_CHANGE_REASON" });
  const previousDepartmentId = existing.departmentId;
  const updated = await tx.studentDepartmentAssignment.update({ where: { id: existing.id }, data: { departmentId, assignedByUserId: actorUserId, reason } });
  await tx.studentDepartmentAssignmentAudit.create({ data: { assignmentId: existing.id, previousDepartmentId, newDepartmentId: departmentId, actorUserId, reason } });
  return updated;
}

export async function validateDepartmentChoice(prisma, { className, term, departmentId }) {
  const error = departmentAssignmentError({ className, term, departmentId });
  if (error) return { error };
  if (!departmentId) return { department: null };
  const department = await prisma.department.findUnique({ where: { id: departmentId }, select: { id: true, name: true } });
  if (!department || !SCHOOL_DEPARTMENTS.includes(department.name)) return { error: "Choose one of the eight existing technical departments." };
  return { department };
}
