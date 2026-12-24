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
      const [availability, requirements, history] = await Promise.all([
        prisma.tc1CurriculumSubjectAvailability.findMany({ where: { sessionId, subjectId: { in: subjectIds } } }),
        prisma.classSubjectRequirement.findMany({ where: { classId: resolved.classId, sessionId, subjectId: { in: subjectIds }, term: "FIRST", departmentId: null, scopeKey: "TC1_FIRST_COMPULSORY" }, select: { subjectId: true } }),
        prisma.tc1CurriculumSubjectAvailabilityAudit.findMany({ where: { sessionId, subjectId: { in: subjectIds } }, include: { actor: { select: { id: true, email: true, username: true } } }, orderBy: [{ createdAt: "desc" }, { id: "desc" }] })
      ]);
      const availabilityBySubject = new Map(availability.map(row => [row.subjectId, row]));
      const configuredIds = new Set(requirements.map(row => row.subjectId));
      const historyBySubject = new Map();
      for (const change of history) {
        if (!historyBySubject.has(change.subjectId)) historyBySubject.set(change.subjectId, []);
        historyBySubject.get(change.subjectId).push(change);
      }
      return res.json({ sessionId, classId: resolved.classId, subjects: resolved.mapped.map(({ requiredName, subject }) => {
        const current = availabilityBySubject.get(subject.id);
        return { subjectId: subject.id, subjectName: requiredName, catalogueName: subject.name, configured: configuredIds.has(subject.id), isOffered: current?.isOffered ?? true, updatedAt: current?.updatedAt ?? null, history: historyBySubject.get(subject.id) || [] };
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
        const requirement = await tx.classSubjectRequirement.findFirst({ where: { classId: resolved.classId, sessionId, subjectId, term: "FIRST", departmentId: null, scopeKey: "TC1_FIRST_COMPULSORY" }, select: { id: true } });
        if (!requirement) return { missingRequirement: true };

        const state = await tx.tc1CurriculumSubjectAvailability.findUnique({ where: { sessionId_subjectId: { sessionId, subjectId } } });
        const previousIsOffered = state?.isOffered ?? true;
        if (previousIsOffered === isOffered) return { unchanged: true, isOffered };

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
