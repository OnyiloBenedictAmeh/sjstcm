import { resolveTc1FirstTermCurriculum } from "./tc1-first-term-curriculum.js";

const clean = value => typeof value === "string" ? value.trim() : "";
const isRequestId = value => typeof value === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

function sameRequest(row, { sessionId, subjectId, isOffered, reason, actorUserId }) {
  return row.sessionId === sessionId && row.subjectId === subjectId && row.newIsOffered === isOffered
    && row.reason === reason && row.actorUserId === actorUserId;
}

function activeChangeBlock(registration, result, submission, publication) {
  if (registration) return "This subject already has student registrations in the selected session. Resolve those registrations through an approved academic records process before changing availability.";
  if (result) return "This subject already has marks in the selected session. Preserve those marks and resolve them through an approved academic records process before changing availability.";
  if (submission) return "This subject already has a result submission in the selected session. Resolve the submission through the result review process before changing availability.";
  if (publication) return "First Term results for this class and session are already published. Published results cannot be changed by subject availability.";
  return null;
}

export function registerTc1CurriculumAvailabilityRoutes(app, prisma, { admin, serializable, fail }) {
  app.get("/api/admin/results/classes/:classId/curriculum/tc1-first-term/availability", ...admin, async (req, res) => {
    const sessionId = clean(req.query.sessionId);
    if (!sessionId) return res.status(400).json({ error: "Choose an academic session." });
    try {
      const resolved = await resolveTc1FirstTermCurriculum(prisma, sessionId);
      if (resolved.classId !== req.params.classId) return res.status(404).json({ error: "The selected class is not the configured TC1 class." });
      const subjectIds = resolved.mapped.map(row => row.subject.id);
      const period = await prisma.resultPeriod.findFirst({ where: { sessionId, term: "FIRST" }, orderBy: { createdAt: "desc" }, select: { id: true } });
      const [availability, requirements, history, registrations, scores, submissions, publication, assignments, roster] = await Promise.all([
        prisma.tc1CurriculumSubjectAvailability.findMany({ where: { sessionId, subjectId: { in: subjectIds } } }),
        prisma.classSubjectRequirement.findMany({ where: { classId: resolved.classId, sessionId, subjectId: { in: subjectIds }, term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON" }, select: { subjectId: true } }),
        prisma.tc1CurriculumSubjectAvailabilityAudit.findMany({ where: { sessionId, subjectId: { in: subjectIds } }, include: { actor: { select: { id: true, email: true, username: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] }),
        prisma.studentSubjectRegistration.findMany({ where: { classId: resolved.classId, sessionId, term: "FIRST", status: "REGISTERED" }, select: { subjectId: true, enrollmentId: true } }),
        period ? prisma.studentSubjectResult.findMany({ where: { classId: resolved.classId, sessionId, subjectId: { in: subjectIds }, resultPeriodId: period.id }, select: { subjectId: true, enrollmentId: true, attendance: true, caScore: true, ca1Score: true, ca2Score: true, ca3Score: true, ca4Score: true, examScore: true } }) : Promise.resolve([]),
        period ? prisma.resultSubmission.findMany({ where: { classId: resolved.classId, resultPeriodId: period.id, subjectId: { in: subjectIds } }, select: { subjectId: true, status: true } }) : Promise.resolve([]),
        period ? prisma.classResultPublication.findFirst({ where: { classId: resolved.classId, resultPeriodId: period.id }, select: { id: true } }) : Promise.resolve(null),
        prisma.teachingAssignment.findMany({ where: { classId: resolved.classId, sessionId, subjectId: { in: subjectIds }, isPrimary: true }, select: { subjectId: true } }),
        prisma.enrollment.findMany({ where: { classId: resolved.classId, sessionId, status: { not: "WITHDRAWN" }, student: { status: { not: "INACTIVE" } } }, select: { id: true } })
      ]);
      const availabilityBySubject = new Map(availability.map(row => [row.subjectId, row]));
      const configuredIds = new Set(requirements.map(row => row.subjectId));
      const rosterIds = new Set(roster.map(row => row.id));
      const validRegistrations = registrations.filter(row => rosterIds.has(row.enrollmentId));
      const registrationKeys = new Set(registrations.map(row => `${row.subjectId}:${row.enrollmentId}`));
      const registrationCounts = new Map();
      for (const row of validRegistrations) registrationCounts.set(row.subjectId, (registrationCounts.get(row.subjectId) || 0) + 1);
      const scoreCounts = new Map();
      const completeScoreCounts = new Map();
      for (const row of scores) {
        if (!rosterIds.has(row.enrollmentId)) continue;
        if (registrations.length && !registrationKeys.has(`${row.subjectId}:${row.enrollmentId}`)) continue;
        if ([row.caScore, row.ca1Score, row.ca2Score, row.ca3Score, row.ca4Score, row.examScore].some(value => value != null)) scoreCounts.set(row.subjectId, (scoreCounts.get(row.subjectId) || 0) + 1);
        const complete = row.attendance === "ABSENT" || (row.examScore != null && (row.caScore != null || [row.ca1Score, row.ca2Score, row.ca3Score, row.ca4Score].every(value => value != null)));
        if (complete) completeScoreCounts.set(row.subjectId, (completeScoreCounts.get(row.subjectId) || 0) + 1);
      }
      const submissionBySubject = new Map(submissions.map(row => [row.subjectId, row.status]));
      const assignedIds = new Set(assignments.map(row => row.subjectId));
      const historyBySubject = new Map();
      for (const change of history) {
        if (!historyBySubject.has(change.subjectId)) historyBySubject.set(change.subjectId, []);
        historyBySubject.get(change.subjectId).push(change);
      }
      return res.json({ sessionId, classId: resolved.classId, subjects: resolved.mapped.map(({ requiredName, subject }) => {
        const current = availabilityBySubject.get(subject.id);
        const configured = configuredIds.has(subject.id);
        const registrationCount = registrationCounts.get(subject.id) || 0;
        const expectedStudentCount = registrations.length ? registrationCount : roster.length;
        const studentsWithScores = period ? (scoreCounts.get(subject.id) ?? 0) : null;
        const studentsWithCompleteScores = period ? (completeScoreCounts.get(subject.id) ?? 0) : null;
        const scoreEntryIncluded = assignedIds.has(subject.id) && current?.isOffered !== false;
        const scoreEntryActivity = current?.isOffered === false ? "NOT_OFFERED"
          : !period ? "NO_RESULT_PERIOD"
            : registrations.length > 0 && registrationCount === 0 ? "NO_SUBJECT_REGISTRATIONS"
            : expectedStudentCount === 0 ? "NO_ACTIVE_STUDENTS"
              : studentsWithScores === 0 ? "NO_SCORES_ENTERED"
                : studentsWithCompleteScores === expectedStudentCount ? "COMPLETE"
                  : "INCOMPLETE";
        return {
          subjectId: subject.id,
          subjectName: requiredName,
          catalogueName: subject.name,
          configured,
          availabilityStatus: current ? (current.isOffered ? "OFFERED" : "NOT_OFFERED") : "NOT_REVIEWED",
          isOffered: current?.isOffered ?? true,
          scoreEntryIncluded,
          marksheetIncluded: configured && (validRegistrations.length === 0 || registrationCount > 0) && current?.isOffered !== false,
          marksheetUsesCurriculumFallback: configured && validRegistrations.length === 0 && current?.isOffered !== false,
          registeredStudentCount: registrationCount,
          expectedStudentCount,
          studentsWithScores,
          studentsWithCompleteScores,
          scoreEntryActivity,
          submissionStatus: submissionBySubject.get(subject.id) ?? null,
          resultsPublished: Boolean(publication),
          updatedAt: current?.updatedAt ?? null,
          history: historyBySubject.get(subject.id) || []
        };
      }) });
    } catch (error) {
      if (error?.code === "TC1_CURRICULUM_INVALID") return res.status(409).json({ error: error.message, missingSubjects: error.missingSubjects || [], ambiguousSubjects: error.ambiguousSubjects || [] });
      return fail(res, error, "TC1 CURRICULUM AVAILABILITY LIST ERROR");
    }
  });

  app.post("/api/admin/results/classes/:classId/curriculum/tc1-first-term/availability", ...admin, async (req, res) => {
    const sessionId = clean(req.body?.sessionId), subjectId = clean(req.body?.subjectId);
    const isOffered = req.body?.isOffered, reason = clean(req.body?.reason), requestId = clean(req.body?.requestId);
    if (!sessionId || !subjectId || typeof isOffered !== "boolean") return res.status(400).json({ error: "Session, subject, and offered/not-offered availability are required." });
    if (reason.length < 8 || reason.length > 1000) return res.status(400).json({ error: "Enter a meaningful reason between 8 and 1000 characters." });
    if (!isRequestId(requestId)) return res.status(400).json({ error: "A valid request ID is required so retries do not create duplicate audit records." });
    const actorUserId = req.user.sub;
    const request = { sessionId, subjectId, isOffered, reason, actorUserId };
    try {
      const outcome = await serializable(prisma, async tx => {
        const priorRequest = await tx.tc1CurriculumSubjectAvailabilityAudit.findUnique({ where: { requestId } });
        if (priorRequest) return sameRequest(priorRequest, request) ? { replayed: true, change: priorRequest } : { requestConflict: true };

        const resolved = await resolveTc1FirstTermCurriculum(tx, sessionId);
        if (resolved.classId !== req.params.classId) return { missingClass: true };
        const subject = resolved.mapped.find(row => row.subject.id === subjectId)?.subject;
        if (!subject) return { invalidSubject: true };
        const requirement = await tx.classSubjectRequirement.findFirst({ where: { classId: resolved.classId, sessionId, subjectId, term: "FIRST", departmentId: null, scopeKey: "FIRST:COMMON" }, select: { id: true } });
        if (!requirement) return { missingRequirement: true };

        const state = await tx.tc1CurriculumSubjectAvailability.findUnique({ where: { sessionId_subjectId: { sessionId, subjectId } } });
        const previousIsOffered = state?.isOffered ?? true;
        if (state && previousIsOffered === isOffered) return { unchanged: true, isOffered };

        if (!isOffered) {
          const [registration, result, submission, publication] = await Promise.all([
            tx.studentSubjectRegistration.findFirst({ where: { classId: resolved.classId, sessionId, term: "FIRST", subjectId } }),
            tx.studentSubjectResult.findFirst({ where: { classId: resolved.classId, subjectId, resultPeriod: { sessionId, term: "FIRST" } }, select: { id: true } }),
            tx.resultSubmission.findFirst({ where: { classId: resolved.classId, subjectId, resultPeriod: { sessionId, term: "FIRST" } }, select: { id: true, status: true } }),
            tx.classResultPublication.findFirst({ where: { classId: resolved.classId, resultPeriod: { sessionId, term: "FIRST" } }, select: { id: true } })
          ]);
          const blocked = activeChangeBlock(registration, result, submission, publication);
          if (blocked) return { blocked };
        }

        await tx.tc1CurriculumSubjectAvailability.upsert({
          where: { sessionId_subjectId: { sessionId, subjectId } },
          create: { sessionId, subjectId, isOffered, updatedByUserId: actorUserId },
          update: { isOffered, updatedByUserId: actorUserId }
        });
        const change = await tx.tc1CurriculumSubjectAvailabilityAudit.create({ data: { requestId, sessionId, subjectId, previousIsOffered, newIsOffered: isOffered, reason, actorUserId } });
        return { changed: true, change };
      });

      if (outcome.requestConflict) return res.status(409).json({ error: "This request ID was already used for a different availability change." });
      if (outcome.missingClass) return res.status(404).json({ error: "The selected TC1 class was not found." });
      if (outcome.invalidSubject) return res.status(404).json({ error: "The subject is not one of the 23 approved TC1 First Term subjects." });
      if (outcome.missingRequirement) return res.status(409).json({ error: "Apply the approved TC1 First Term curriculum for this session before changing subject availability." });
      if (outcome.blocked) return res.status(409).json({ error: outcome.blocked, handlingRequired: true });
      if (outcome.unchanged) return res.json({ unchanged: true, isOffered: outcome.isOffered });
      return res.status(outcome.replayed ? 200 : 201).json({ replayed: Boolean(outcome.replayed), change: outcome.change });
    } catch (error) {
      if (error?.code === "TC1_CURRICULUM_INVALID") return res.status(409).json({ error: error.message, missingSubjects: error.missingSubjects || [], ambiguousSubjects: error.ambiguousSubjects || [] });
      if (error?.code === "P2002" || error?.code === "P2034") {
        try {
          const priorRequest = await prisma.tc1CurriculumSubjectAvailabilityAudit.findUnique({ where: { requestId } });
          if (priorRequest && sameRequest(priorRequest, request)) return res.json({ replayed: true, change: priorRequest });
        } catch {}
        return res.status(409).json({ error: "Availability changed concurrently. Refresh the session and review the current state before retrying." });
      }
      return fail(res, error, "TC1 CURRICULUM AVAILABILITY UPDATE ERROR");
    }
  });
}
