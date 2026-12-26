import { isTc1Class, mapExactSubjects } from "./technical-curriculum.js";

export function isTc1FirstTermCommonRequirement(requirement, { className, term }) {
  return isTc1Class(className)
    && term === "FIRST"
    && requirement?.departmentId == null
    && (requirement?.term == null || requirement.term === "FIRST");
}

export function filterNotOfferedTc1FirstTermRequirements(requirements, context) {
  const notOfferedSubjectIds = context?.notOfferedSubjectIds || new Set();
  return requirements.filter(requirement => !isTc1FirstTermCommonRequirement(requirement, context)
    || !notOfferedSubjectIds.has(requirement.subjectId));
}

export class Tc1CurriculumConfigurationError extends Error {
  constructor(message, details = {}) {
    super(message);
    this.name = "Tc1CurriculumConfigurationError";
    this.code = "TC1_CURRICULUM_INVALID";
    Object.assign(this, details);
  }
}

/** Resolve the single TC1 class and all approved existing active catalogue rows. */
export async function resolveTc1FirstTermCurriculum(tx, sessionId) {
  const session = await tx.session.findUnique({ where: { id: sessionId }, select: { id: true } });
  if (!session) throw new Tc1CurriculumConfigurationError("The target academic session was not found.", { missingSession: true });

  const classes = await tx.class.findMany({ select: { id: true, name: true } });
  const tc1Classes = classes.filter(classRow => isTc1Class(classRow.name));
  if (tc1Classes.length !== 1) {
    throw new Tc1CurriculumConfigurationError(
      tc1Classes.length ? "The TC1 class is ambiguous; exactly one TC1 class is required." : "The TC1 class is missing.",
      { tc1ClassCount: tc1Classes.length }
    );
  }
  const classRow = tc1Classes[0];

  const catalogue = await tx.subject.findMany({ where: { isActive: true }, select: { id: true, name: true, isActive: true } });
  const { mapped, missing, ambiguous } = mapExactSubjects(catalogue);
  if (missing.length || ambiguous.length) {
    const issues = [
      missing.length ? `missing: ${missing.join(", ")}` : "",
      ambiguous.length ? `ambiguous: ${ambiguous.map(item => `${item.requiredName} (${item.subjectIds.length} matches)`).join(", ")}` : ""
    ].filter(Boolean).join("; ");
    throw new Tc1CurriculumConfigurationError(`TC1 First Term curriculum catalogue is incomplete or ambiguous (${issues}).`, { missingSubjects: missing, ambiguousSubjects: ambiguous });
  }

  return { sessionId, classId: classRow.id, mapped };
}

/** Ensure the common TC1 First Term curriculum exists for one session. */
export async function ensureTc1FirstTermCurriculum(tx, sessionId) {
  const resolved = await resolveTc1FirstTermCurriculum(tx, sessionId);
  const existing = await tx.classSubjectRequirement.findMany({
    where: { classId: resolved.classId, sessionId, OR: [{ term: null }, { term: "FIRST" }] },
    select: { subjectId: true, departmentId: true }
  });
  const existingCommon = new Set(existing.filter(row => row.departmentId == null).map(row => row.subjectId));
  let created = 0;
  for (const { subject } of resolved.mapped) {
    if (existingCommon.has(subject.id)) continue;
    await tx.classSubjectRequirement.create({
      data: {
        classId: resolved.classId,
        sessionId,
        subjectId: subject.id,
        term: "FIRST",
        departmentId: null,
        scopeKey: "FIRST:COMMON"
      }
    });
    existingCommon.add(subject.id);
    created++;
  }
  return { classId: resolved.classId, sessionId, configured: resolved.mapped.length, created };
}

export async function getNotOfferedTc1SubjectIds(prisma, { classId, className, sessionId, term, subjectIds = [] }) {
  if (!isTc1Class(className) || term !== "FIRST" || !subjectIds.length) return new Set();
  const rows = await prisma.tc1CurriculumSubjectAvailability.findMany({
    where: { sessionId, subjectId: { in: subjectIds }, isOffered: false },
    select: { subjectId: true }
  });
  return new Set(rows.map(row => row.subjectId));
}
