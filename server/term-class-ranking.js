import { competitionPosition } from "./annual-report.js";
import { filterNotOfferedTc1FirstTermRequirements, getNotOfferedTc1SubjectIds } from "./tc1-first-term-curriculum.js";
import { sortStudentsByName } from "./student-name-order.js";

const completeCA = result =>
  [result.ca1Score, result.ca2Score, result.ca3Score, result.ca4Score].every(Number.isFinite) || Number.isFinite(result.caScore);

export function ordinalClassPosition(position) {
  if (!Number.isInteger(position) || position < 1) return null;
  const remainder100 = position % 100;
  const suffix = remainder100 >= 11 && remainder100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" }[position % 10] || "th");
  return `${position}${suffix}`;
}

export function isTechnicalCollegeClass(classRecord) {
  const label = `${classRecord?.name || ""} ${classRecord?.level || ""}`;
  return /(?:^|\W)TC\s*[123](?:\W|$)/i.test(label) || /technical\s+college\s*[123]/i.test(label);
}

/**
 * Reads a published class term from its registered subjects and approved rows.
 * Subjects are complete only when every applicable registered subject has a
 * present, complete approved score. Incomplete and absent results never rank.
 */
export async function loadTermClassResults(prisma, { periodId, classId, arm = null }) {
  const period = await prisma.resultPeriod.findUnique({ where: { id: periodId }, include: { session: true } });
  if (!period) return null;

  const [publication, classRecord, enrollments, requirements, registrations, results, exemptions] = await Promise.all([
    prisma.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId } }),
    prisma.class.findUnique({ where: { id: classId } }),
    prisma.enrollment.findMany({
      where: { classId, sessionId: period.sessionId, status: { not: "WITHDRAWN" }, ...(arm ? { arm } : {}) },
      include: {
        student: { select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, photoUrl: true } },
        departmentAssignments: { where: { term: period.term }, include: { department: { select: { id: true, name: true } } } }
      },
      orderBy: [{ student: { lastName: "asc" } }, { student: { firstName: "asc" } }, { student: { middleName: "asc" } }]
    }),
    prisma.classSubjectRequirement.findMany({ where: { classId, sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] }, include: { subject: { select: { id: true, name: true } } } }),
    prisma.studentSubjectRegistration.findMany({ where: { classId, sessionId: period.sessionId, term: period.term, status: "REGISTERED" }, include: { subject: { select: { id: true, name: true } } } }),
    prisma.studentSubjectResult.findMany({ where: { resultPeriodId: period.id, classId, submission: { status: "APPROVED" } }, include: { subject: { select: { id: true, name: true } } } }),
    prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: period.id, requirement: { classId } }, select: { requirement: { select: { subjectId: true } } } })
  ]);
  if (!classRecord) return null;

  const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId, className: classRecord.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
  const effectiveRequirements = filterNotOfferedTc1FirstTermRequirements(requirements, { className: classRecord.name, term: period.term, notOfferedSubjectIds });

  const enrolledIds = new Set(enrollments.map(row => row.id));
  const validRegistrations = registrations.filter(row => enrolledIds.has(row.enrollmentId) && !notOfferedSubjectIds.has(row.subjectId));
  const legacyRequirements = validRegistrations.length === 0;
  const exemptSubjectIds = new Set(exemptions.map(row => row.requirement.subjectId));
  const requirementsBySubject = new Map(requirements.map(row => [row.subjectId, row]));
  const resultsByEnrollment = new Map();
  for (const result of results) {
    if (!enrolledIds.has(result.enrollmentId) || notOfferedSubjectIds.has(result.subjectId)) continue;
    const key = result.enrollmentId;
    if (!resultsByEnrollment.has(key)) resultsByEnrollment.set(key, new Map());
    resultsByEnrollment.get(key).set(result.subjectId, result);
  }

  const students = enrollments.map(enrollment => {
    const departmentAssignment = enrollment.departmentAssignments.find(item => item.term === period.term) || null;
    const departmentId = departmentAssignment?.departmentId || null;
    const department = departmentAssignment?.department?.name || null;
    let subjects;
    if (legacyRequirements) {
      subjects = effectiveRequirements
        .filter(requirement => requirement.departmentId == null || requirement.departmentId === departmentId)
        .map(requirement => requirement.subject);
    } else {
      subjects = validRegistrations
        .filter(registration => registration.enrollmentId === enrollment.id && (registration.departmentId == null || registration.departmentId === departmentId))
        .map(registration => registration.subject);
    }
    const uniqueSubjects = [...new Map(subjects.filter(subject => !exemptSubjectIds.has(subject.id)).map(subject => [subject.id, subject])).values()]
      .sort((a, b) => a.name.localeCompare(b.name));
    const bySubject = resultsByEnrollment.get(enrollment.id) || new Map();
    const rows = uniqueSubjects.map(subject => {
      const result = bySubject.get(subject.id);
      return result ? {
        subjectId: subject.id,
        subject: subject.name,
        ca1Score: result.ca1Score,
        ca2Score: result.ca2Score,
        ca3Score: result.ca3Score,
        ca4Score: result.ca4Score,
        caScore: result.caScore,
        examScore: result.examScore,
        totalScore: result.totalScore,
        grade: result.grade,
        position: result.position,
        attendance: result.attendance
      } : {
        subjectId: subject.id, subject: subject.name,
        ca1Score: null, ca2Score: null, ca3Score: null, ca4Score: null,
        caScore: null, examScore: null, totalScore: null, grade: null,
        position: null, attendance: null
      };
    });
    const notTaughtRows = effectiveRequirements
      .filter(requirement => exemptSubjectIds.has(requirement.subjectId) && (requirement.departmentId == null || requirement.departmentId === departmentId))
      .map(requirement => ({
        subjectId: requirement.subjectId,
        subject: requirement.subject.name,
        ca1Score: null, ca2Score: null, ca3Score: null, ca4Score: null,
        caScore: null, examScore: null, totalScore: null, grade: "Not taught",
        position: null, attendance: null, notTaught: true
      }));
    const complete = uniqueSubjects.length > 0 && rows.every(row => {
      const source = bySubject.get(row.subjectId);
      return source && source.attendance === "PRESENT" && completeCA(source) && Number.isFinite(source.examScore) && Number.isFinite(source.totalScore);
    });
    const passedSubjects = rows.filter(row => Number.isFinite(row.totalScore) && row.totalScore >= 40).length;
    const failedSubjects = rows.filter(row => Number.isFinite(row.totalScore) && row.totalScore < 40).length;
    const totalMarks = complete ? rows.reduce((sum, row) => sum + row.totalScore, 0) : null;
    return {
      enrollmentId: enrollment.id,
      arm: enrollment.arm || null,
      ...enrollment.student,
      department,
      departmentId,
      class: classRecord,
      results: [...rows, ...notTaughtRows],
      complete,
      summary: {
        registeredSubjects: uniqueSubjects.length,
        totalMarks,
        average: complete ? totalMarks / uniqueSubjects.length : null,
        passedSubjects,
        failedSubjects,
        passStatus: complete ? (failedSubjects === 0 ? "PASS" : "FAIL") : null,
        overallPosition: null,
        positionNumber: null,
        classSize: null
      }
    };
  });

  const rankable = publication
    ? students.filter(student => student.complete).map(student => ({ key: student.id, average: student.summary.average }))
    : [];
  for (const student of students) {
    const position = publication && student.complete ? competitionPosition(rankable, student.id) : null;
    student.summary.positionNumber = position;
    student.summary.classSize = rankable.length || null;
    student.summary.overallPosition = position == null ? null : `${ordinalClassPosition(position)} of ${rankable.length}`;
  }

  return { period, class: classRecord, published: Boolean(publication), students: sortStudentsByName(students) };
}
