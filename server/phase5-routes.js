import { currentSchoolSettings, defaultReportSheet, defaultSchoolSettings, saveSettingsVersion, validateSettingsSection } from "./central-settings.js";
import { registerAnnualReportRoutes } from "./annual-report-routes.js";
import { loadTermClassResults } from "./term-class-ranking.js";
import { filterNotOfferedTc1FirstTermRequirements, getNotOfferedTc1SubjectIds } from "./tc1-first-term-curriculum.js";
import { ACADEMIC_TERMS, departmentAssignmentError, isTechnicalClass, saveEnrollmentDepartment, validateDepartmentChoice } from "./student-department-assignments.js";
import { resolveEnrollmentDepartmentArm, technicalClassKey } from "./technical-college-arms.js";

const TERMS = new Set(["FIRST", "SECOND", "THIRD"]);
const technicalCollegeResultColumns = () => [
  ["subject", "Subject"], ["ca1Score", "CA1 / 10"], ["ca2Score", "CA2 / 10"], ["ca3Score", "CA3 / 10"], ["ca4Score", "CA4 / 10"],
  ["caScore", "CA total / 40"], ["examScore", "Exam / 60"], ["totalScore", "Total / 100"], ["grade", "Grade"]
].map(([id, label], order) => ({ id, label, visible: true, order: order + 1 }));
const fail = (res, message, status = 400) => res.status(status).json({ error: message });
const clean = value => typeof value === "string" ? value.trim() : "";
const plain = value => value == null ? null : JSON.parse(JSON.stringify(value));

export function assessPromotion({ results, requiredSubjectIds, subjectRequirements = [], minimumAverage = 45 }) {
  const bySubject = new Map(results.map(result => [result.subjectId, result]));
  const missing = requiredSubjectIds.filter(id => !bySubject.has(id));
  const unresolved = results.filter(result => result.attendance !== "PRESENT" || !Number.isFinite(result.totalScore));
  if (!requiredSubjectIds.length || missing.length || unresolved.length) return { eligibility: "REVIEW_REQUIRED", average: null, missingSubjectIds: missing, unresolvedSubjectIds: unresolved.map(item => item.subjectId) };
  const average = results.filter(result => requiredSubjectIds.includes(result.subjectId)).reduce((sum, result) => sum + result.totalScore, 0) / requiredSubjectIds.length;
  const failedRequirements = subjectRequirements.filter(rule => requiredSubjectIds.includes(rule.subjectId) && (bySubject.get(rule.subjectId)?.totalScore ?? -1) < rule.minimumScore);
  return { eligibility: average >= minimumAverage && !failedRequirements.length ? "ELIGIBLE" : "INELIGIBLE", average: Math.round(average * 100) / 100, missingSubjectIds: [], unresolvedSubjectIds: [], failedSubjectIds: failedRequirements.map(rule => rule.subjectId) };
}

export function registerPhase5Routes(app, prisma, auth, allow, requirePermission) {
  registerAnnualReportRoutes(app, prisma, auth, allow, requirePermission);
  const configForPeriod = async period => {
    if (period?.settingsVersionId && prisma.schoolSettingsVersion) {
      const version = await prisma.schoolSettingsVersion.findUnique({ where: { id: period.settingsVersionId }, select: { config: true } });
      if (version?.config) return version.config;
    }
    return null;
  };
  // Academic policy and report layout remain period-versioned, while principal
  // details are current school identity data and must be reflected on every
  // reprint. Overlay only the school profile so historical result calculations,
  // payment rules and report templates stay tied to their original period.
  const reportCardConfigForPeriod = async (period, storedConfig) => {
    const config = storedConfig || defaultSchoolSettings();
    const current = await prisma.schoolSettingsCurrent?.findUnique?.({
      where: { id: "default" },
      select: { version: { select: { config: true } } }
    });
    const currentProfile = current?.version?.config?.schoolProfile;
    if (!currentProfile) return config;
    return { ...config, schoolProfile: { ...config.schoolProfile, ...currentProfile } };
  };
  const promotionPolicyForPeriod = async period => {
    const config = await configForPeriod(period);
    if (config?.promotion) return { minimumAverage: config.promotion.minimumAverage, subjectRequirements: config.promotion.subjectRequirements, reviewSettings: config.promotion.reviewSettings };
    return { ...(await prisma.promotionPolicy.upsert({ where: { id: "default" }, create: { id: "default" }, update: {}, include: { subjectRequirements: true } })), reviewSettings: { requireReason: true, allowOverride: true } };
  };
  const staffCurrent = async (req, res, next) => {
    if (req.user.role !== "STAFF") return next();
    try {
      const profile = await prisma.staffProfile.findUnique({ where: { userId: req.user.sub }, select: { employmentStatus: true } });
      if (profile?.employmentStatus !== "CURRENT") return fail(res, "Current staff employment is required.", 403);
      return next();
    } catch { return fail(res, "Unable to verify staff employment.", 500); }
  };
  const bursary = [auth, allow("ADMIN", "STAFF"), requirePermission("BURSARY_PAYMENTS_MANAGE"), staffCurrent];
  const settingsAccess = [auth, allow("ADMIN", "STAFF"), requirePermission("RESULT_CARD_SETTINGS_MANAGE"), staffCurrent];
  const centralSettingsAdmin = [auth, allow("ADMIN"), requirePermission("SYSTEM_MANAGE")];
  const promotionAdmin = [auth, allow("ADMIN"), requirePermission("PROMOTIONS_MANAGE")];

  app.get("/api/admin/result-card/settings", ...settingsAccess, async (_req, res) => {
    try { return res.json(await prisma.resultCardSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} })); }
    catch { return fail(res, "Unable to load result-card settings.", 500); }
  });
  app.get("/api/admin/result-card/sessions", ...bursary, async (_req, res) => {
    try { return res.json(await prisma.session.findMany({ select: { id: true, name: true }, orderBy: { startDate: "desc" } })); }
    catch { return fail(res, "Unable to load academic sessions.", 500); }
  });
  app.put("/api/admin/result-card/settings", ...centralSettingsAdmin, async (req, res) => {
    const price = Number(req.body?.price), scope = req.body?.scope, paymentRequired = req.body?.paymentRequired, reason = clean(req.body?.reason), schoolAddress = clean(req.body?.schoolAddress);
    if (!Number.isFinite(price) || price < 0 || price > 10000000 || (paymentRequired && price <= 0) || !["PER_TERM", "PER_SESSION"].includes(scope) || typeof paymentRequired !== "boolean" || reason.length < 4 || schoolAddress.length > 300) return fail(res, "Enter a valid non-negative price, collection scope, print requirement, school address and change reason. A payment requirement needs a price above zero.");
    try {
      const current = await currentSchoolSettings(prisma, req.user.sub);
      const config = JSON.parse(JSON.stringify(current.config));
      config.finance = { ...config.finance, price, scope, paymentRequired, schoolAddress };
      const invalid = await validateSettingsSection(prisma, "finance", config.finance);
      if (invalid) return fail(res, invalid, 400);
      const version = await saveSettingsVersion(prisma, { actorUserId: req.user.sub, section: "finance", reason, config });
      return res.json({ ...version.config.finance, revision: version.revision });
    } catch {
      return fail(res, "Unable to save result-card settings.", 500);
    }
  });
  app.get("/api/admin/result-card/payments", ...bursary, async (req, res) => {
    try { return res.json(await prisma.resultCardPayment.findMany({ where: { ...(req.query.studentId ? { studentId: String(req.query.studentId) } : {}) }, include: { student: { select: { studentId: true, firstName: true, lastName: true } }, session: { select: { name: true } }, audits: { orderBy: { createdAt: "desc" } } }, orderBy: { paidAt: "desc" } })); }
    catch { return fail(res, "Unable to load payment records.", 500); }
  });
  app.post("/api/admin/result-card/payments", ...bursary, async (req, res) => {
    const { studentId, sessionId, term } = req.body || {}, amount = Number(req.body?.amount), method = req.body?.method || "CASH", referenceNumber = clean(req.body?.referenceNumber), paidAt = new Date(req.body?.paidAt);
    if (![studentId, sessionId].every(value => typeof value === "string" && value.trim()) || !TERMS.has(term) || !Number.isFinite(amount) || amount <= 0 || !["CASH", "BANK_DEPOSIT", "OTHER"].includes(method) || !referenceNumber || referenceNumber.length > 100 || !Number.isFinite(paidAt.getTime())) return fail(res, "Student, session, term, positive amount, payment method, receipt/reference and valid date are required.");
    try {
      const [student, session, settings] = await Promise.all([prisma.student.findFirst({ where: { OR: [{ id: studentId }, { studentId }] } }), prisma.session.findUnique({ where: { id: sessionId } }), prisma.resultCardSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} })]);
      if (!student || !session) return fail(res, "Student or academic session was not found.", 404);
      if (Number(settings.price) <= 0) return fail(res, "Configure a result-card price before recording payments.", 409);
      if (amount !== Number(settings.price)) return fail(res, `Recorded amount must match the configured result-card price (${Number(settings.price).toFixed(2)}).`, 409);
      const row = await prisma.$transaction(async tx => {
        const payment = await tx.resultCardPayment.create({ data: { studentId: student.id, sessionId, term, amount, method, referenceNumber, paidAt, status: "CONFIRMED", recordedByUserId: req.user.sub } });
        await tx.resultCardPaymentAudit.create({ data: { paymentId: payment.id, actorUserId: req.user.sub, action: "RECORDED", reason: `Payment recorded by ${req.user.role === "ADMIN" ? "Admin" : "bursary staff"}`, after: plain(payment) } });
        return payment;
      });
      return res.status(201).json(row);
    } catch (error) { return fail(res, error?.code === "P2002" ? "That receipt/reference number is already recorded." : "Unable to record payment.", error?.code === "P2002" ? 409 : 500); }
  });
  app.patch("/api/admin/result-card/payments/:paymentId", ...bursary, async (req, res) => {
    const reason = clean(req.body?.reason), data = {};
    for (const key of ["studentId", "sessionId", "term", "method", "referenceNumber"]) if (Object.hasOwn(req.body || {}, key)) data[key] = req.body[key];
    if (Object.hasOwn(req.body || {}, "amount")) data.amount = Number(req.body.amount);
    if (Object.hasOwn(req.body || {}, "paidAt")) data.paidAt = new Date(req.body.paidAt);
    if (reason.length < 4 || !Object.keys(data).length || (data.amount != null && (!Number.isFinite(data.amount) || data.amount <= 0)) || (data.term && !TERMS.has(data.term)) || (data.method && !["CASH", "BANK_DEPOSIT", "OTHER"].includes(data.method)) || (data.referenceNumber != null && (!clean(data.referenceNumber) || clean(data.referenceNumber).length > 100)) || (data.paidAt && !Number.isFinite(data.paidAt.getTime()))) return fail(res, "Provide valid correction fields and a reason of at least four characters.");
    try {
      const before = await prisma.resultCardPayment.findUnique({ where: { id: req.params.paymentId } });
      if (!before) return fail(res, "Payment not found.", 404);
      if (before.status !== "CONFIRMED") return fail(res, "Reversed payments cannot be corrected.", 409);
      const settings = await prisma.resultCardSettings.upsert({ where: { id: "default" }, create: { id: "default" }, update: {} });
      if (data.amount != null && data.amount !== Number(settings.price)) return fail(res, "Corrected amount must match the configured result-card price.", 409);
      if (data.studentId && !await prisma.student.findUnique({ where: { id: data.studentId } })) return fail(res, "Corrected student was not found.", 404);
      if (data.sessionId && !await prisma.session.findUnique({ where: { id: data.sessionId } })) return fail(res, "Corrected session was not found.", 404);
      const after = await prisma.$transaction(async tx => {
        const changed = await tx.resultCardPayment.update({ where: { id: before.id }, data });
        await tx.resultCardPaymentAudit.create({ data: { paymentId: before.id, actorUserId: req.user.sub, action: "CORRECTED", reason, before: plain(before), after: plain(changed) } });
        return changed;
      });
      return res.json(after);
    } catch { return fail(res, "Unable to correct payment.", 500); }
  });
  app.post("/api/admin/result-card/payments/:paymentId/reverse", ...bursary, async (req, res) => {
    const reason = clean(req.body?.reason);
    if (reason.length < 4) return fail(res, "A reversal reason of at least four characters is required.");
    try {
      const before = await prisma.resultCardPayment.findUnique({ where: { id: req.params.paymentId } });
      if (!before) return fail(res, "Payment not found.", 404);
      if (before.status !== "CONFIRMED") return fail(res, "Payment is already reversed.", 409);
      const after = await prisma.$transaction(async tx => {
        const changed = await tx.resultCardPayment.update({ where: { id: before.id }, data: { status: "REVERSED", reversedAt: new Date(), reverseReason: reason } });
        await tx.resultCardPaymentAudit.create({ data: { paymentId: before.id, actorUserId: req.user.sub, action: "REVERSED", reason, before: plain(before), after: plain(changed) } });
        return changed;
      });
      return res.json(after);
    } catch { return fail(res, "Unable to reverse payment.", 500); }
  });

  // The public results endpoint remains payment-free. Only this identity-scoped
  // official-card payload applies the configured payment gate.
  app.get("/api/student/results/card", auth, allow("STUDENT"), async (req, res) => {
    const sessionId = clean(req.query.sessionId), term = clean(req.query.term).toUpperCase();
    if (!sessionId || !TERMS.has(term)) return fail(res, "Choose a session and term.");
    try {
      const student = await prisma.student.findUnique({ where: { userId: req.user.sub }, select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, photoUrl: true, dateOfBirth: true, gender: true, enrollments: { where: { sessionId }, include: { class: true, departmentAssignments: { where: { term }, include: { department: true } } } } } });
      if (!student) return fail(res, "Student profile not found.", 404);
      const period = await prisma.resultPeriod.findUnique({ where: { sessionId_term: { sessionId, term } }, include: { session: true } });
      if (!period) return fail(res, "No result period exists for this session and term.", 404);
      const enrollment = student.enrollments[0];
      if (!enrollment || !await prisma.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: enrollment.classId } })) return fail(res, "Results have not been published for this student.", 404);
      const storedConfig = await configForPeriod(period);
      const config = await reportCardConfigForPeriod(period, storedConfig);
      const legacySettings = storedConfig ? null : await prisma.resultCardSettings.findUnique({ where: { id: "default" } });
      const settings = storedConfig ? { ...config.finance, schoolProfile: config.schoolProfile } : { ...config.finance, ...legacySettings, schoolProfile: config.schoolProfile };
      if (settings?.paymentRequired) {
        const payment = await prisma.resultCardPayment.findFirst({ where: { studentId: student.id, sessionId, status: "CONFIRMED", ...(settings.scope === "PER_TERM" ? { term } : {}) } });
        if (!payment) return fail(res, "Confirmed payment is required before the official result card can be printed.", 402);
      }
      const cardAddress = settings?.schoolAddress || settings?.schoolProfile?.address;
      if (!clean(cardAddress)) return fail(res, "The school address has not been configured for official result cards.", 409);
      const [results, exemptions, requirements] = await Promise.all([
        prisma.studentSubjectResult.findMany({ where: { studentId: student.id, resultPeriodId: period.id, classId: enrollment.classId, submission: { status: "APPROVED" } }, include: { subject: { select: { name: true } } }, orderBy: { subject: { name: "asc" } } }),
        prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: period.id, requirement: { classId: enrollment.classId } }, include: { requirement: { select: { subjectId: true, subject: { select: { name: true } } } } } }),
        prisma.classSubjectRequirement.findMany({ where: { classId: enrollment.classId, sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] }, include: { subject: { select: { id: true, name: true } } }, orderBy: { subject: { name: "asc" } } })
      ]);
      const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId: enrollment.classId, className: enrollment.class.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
      const offeredRequirements = filterNotOfferedTc1FirstTermRequirements(requirements, { className: enrollment.class.name, term: period.term, notOfferedSubjectIds });
      const classTerm = await loadTermClassResults(prisma, { periodId: period.id, classId: enrollment.classId, arm: enrollment.arm || null }).catch(() => null);
      const technicalCollege = isTechnicalClass(enrollment.class.name);
      const classTermStudent = classTerm?.students.find(row => row.id === student.id);
      const department = enrollment.departmentAssignments?.[0]?.department || (classTermStudent?.department ? { name: classTermStudent.department } : null);
      const resultBySubject = new Map(results.map(row => [row.subjectId, row]));
      const exemptBySubject = new Map(exemptions.map(row => [row.requirement.subjectId, row]));
      const mappedResults = technicalCollege
        ? classTermStudent?.results || []
        : offeredRequirements.map(({ subject }) => { const row = resultBySubject.get(subject.id), exemption = exemptBySubject.get(subject.id); return row ? ({ subject: subject.name, ca1Score: row.ca1Score, ca2Score: row.ca2Score, ca3Score: row.ca3Score, ca4Score: row.ca4Score, caScore: row.caScore, examScore: row.examScore, totalScore: row.totalScore, grade: row.grade, position: row.position, attendance: row.attendance }) : ({ subject: subject.name, ca1Score: null, ca2Score: null, ca3Score: null, ca4Score: null, caScore: null, examScore: null, totalScore: null, grade: exemption ? "Not taught" : null, position: null, attendance: null, notTaught: Boolean(exemption) }); });
      const classSummary = classTermStudent?.summary;
      const policies = config.resultPolicies || {}, eligibleScores = [], reviewCases = [];
      for (const row of mappedResults) {
        if (row.notTaught) continue;
        const score = row.attendance === "ABSENT" || row.totalScore == null ? null : row.totalScore;
        if (score != null) eligibleScores.push(score);
        else {
          const disposition = row.attendance === "ABSENT" ? policies.absent : policies.incomplete;
          if (disposition === "COUNT_AS_ZERO") eligibleScores.push(0);
          if (["REVIEW_REQUIRED","RETAKE_REQUIRED"].includes(disposition)) reviewCases.push(row.subject);
        }
      }
      if (!technicalCollege) for (const exemption of exemptions) {
        if (policies.exempt === "COUNT_AS_ZERO") eligibleScores.push(0);
        if (["REVIEW_REQUIRED","RETAKE_REQUIRED"].includes(policies.exempt)) reviewCases.push(exemption.requirement.subjectId);
      }
      const average = eligibleScores.length ? eligibleScores.reduce((sum, score) => sum + score, 0) / eligibleScores.length : null;
      const reportTemplate = config.reportSheet || defaultReportSheet();
      const cardTemplate = technicalCollege ? { ...reportTemplate, columns: technicalCollegeResultColumns() } : reportTemplate;
      return res.json({ school: { name: settings.schoolProfile?.name || "St. Joseph's Science and Technical College", abbreviation: settings.schoolProfile?.abbreviation || "SJSTC", logoUrl: settings.schoolProfile?.logoUrl || "/assets/images/logo.png", motto: settings.schoolProfile?.motto || "", address: cardAddress, phone: settings.schoolProfile?.phone || "", email: settings.schoolProfile?.email || "", principalName: settings.schoolProfile?.principalName || "", principalSignatureUrl: settings.schoolProfile?.principalSignatureUrl || "", receiptFooter: settings.receiptFooter || "" }, student: { studentId: student.studentId, firstName: student.firstName, middleName: student.middleName, lastName: student.lastName, photoUrl: student.photoUrl, dateOfBirth: student.dateOfBirth, gender: student.gender }, class: enrollment.class, department, session: period.session, term, heading: reportTemplate.heading, template: cardTemplate, assessment: config.assessment || defaultSchoolSettings().assessment, assessmentDomains: config.assessmentDomains || [], resultPolicies: policies, summary: { average: technicalCollege ? classSummary?.average ?? null : average, reviewCases, overallPosition: classSummary?.overallPosition ?? null, positionNumber: classSummary?.positionNumber ?? null, classSize: classSummary?.classSize ?? null }, affectiveAssessments: [], psychomotorAssessments: [], attendance: null, comments: {}, results: mappedResults });
    } catch { return fail(res, "Unable to load official result card.", 500); }
  });

  app.get("/api/admin/results/printing-students", auth, allow("ADMIN"), requirePermission("ACADEMICS_MANAGE"), async (req, res) => {
    const query = clean(req.query.q), sessionId = clean(req.query.sessionId);
    if (query.length < 2 || !sessionId) return fail(res, "Enter at least two characters and choose an academic session.");
    try {
      const students = await prisma.student.findMany({ where: { enrollments: { some: { sessionId, status: { in: ["ENROLLED", "PROMOTED"] } } }, OR: [{ studentId: { contains: query, mode: "insensitive" } }, { firstName: { contains: query, mode: "insensitive" } }, { middleName: { contains: query, mode: "insensitive" } }, { lastName: { contains: query, mode: "insensitive" } }] }, select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true }, orderBy: [{ lastName: "asc" }, { firstName: "asc" }], take: 30 });
      return res.json(students);
    } catch { return fail(res, "Unable to search enrolled students.", 500); }
  });
  app.get("/api/admin/results/card", auth, allow("ADMIN"), requirePermission("ACADEMICS_MANAGE"), async (req, res) => {
    const studentCode = clean(req.query.studentId), sessionId = clean(req.query.sessionId), term = clean(req.query.term).toUpperCase();
    if (!studentCode || !sessionId || !TERMS.has(term)) return fail(res, "Student ID, session and term are required.");
    try {
      const student = await prisma.student.findFirst({ where: { studentId: studentCode }, select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, photoUrl: true, dateOfBirth: true, gender: true, enrollments: { where: { sessionId }, include: { class: true, departmentAssignments: { where: { term }, include: { department: true } } } } } });
      if (!student) return fail(res, "Student profile not found.", 404);
      const period = await prisma.resultPeriod.findUnique({ where: { sessionId_term: { sessionId, term } }, include: { session: true } });
      if (!period) return fail(res, "No result period exists for this session and term.", 404);
      const enrollment = student.enrollments[0];
      if (!enrollment || !await prisma.classResultPublication.findFirst({ where: { resultPeriodId: period.id, classId: enrollment.classId } })) return fail(res, "Results have not been published for this student.", 404);
      const storedConfig = await configForPeriod(period), config = await reportCardConfigForPeriod(period, storedConfig);
      const legacySettings = storedConfig ? null : await prisma.resultCardSettings.findUnique({ where: { id: "default" } });
      const settings = storedConfig ? { ...config.finance, schoolProfile: config.schoolProfile } : { ...config.finance, ...legacySettings, schoolProfile: config.schoolProfile };
      if (settings?.paymentRequired) {
        const payment = await prisma.resultCardPayment.findFirst({ where: { studentId: student.id, sessionId, status: "CONFIRMED", ...(settings.scope === "PER_TERM" ? { term } : {}) } });
        if (!payment) return fail(res, "Confirmed payment is required before the official result card can be printed.", 402);
      }
      const cardAddress = settings?.schoolAddress || settings?.schoolProfile?.address;
      if (!clean(cardAddress)) return fail(res, "The school address has not been configured for official result cards.", 409);
      const [results, exemptions, requirements] = await Promise.all([
        prisma.studentSubjectResult.findMany({ where: { studentId: student.id, resultPeriodId: period.id, classId: enrollment.classId, submission: { status: "APPROVED" } }, include: { subject: { select: { name: true } } }, orderBy: { subject: { name: "asc" } } }),
        prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: period.id, requirement: { classId: enrollment.classId } }, include: { requirement: { select: { subjectId: true, subject: { select: { name: true } } } } } }),
        prisma.classSubjectRequirement.findMany({ where: { classId: enrollment.classId, sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] }, include: { subject: { select: { id: true, name: true } } }, orderBy: { subject: { name: "asc" } } })
      ]);
      const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId: enrollment.classId, className: enrollment.class.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
      const offeredRequirements = filterNotOfferedTc1FirstTermRequirements(requirements, { className: enrollment.class.name, term: period.term, notOfferedSubjectIds });
      const classTerm = await loadTermClassResults(prisma, { periodId: period.id, classId: enrollment.classId, arm: enrollment.arm || null }).catch(() => null);
      const technicalCollege = isTechnicalClass(enrollment.class.name);
      const classTermStudent = classTerm?.students.find(row => row.id === student.id);
      const classSummary = classTermStudent?.summary;
      const department = enrollment.departmentAssignments?.[0]?.department || (classTermStudent?.department ? { name: classTermStudent.department } : null);
      const resultBySubject = new Map(results.map(row => [row.subjectId, row])), exemptBySubject = new Map(exemptions.map(row => [row.requirement.subjectId, row]));
      const mappedResults = technicalCollege
        ? classTermStudent?.results || []
        : offeredRequirements.map(({ subject }) => { const row = resultBySubject.get(subject.id), exemption = exemptBySubject.get(subject.id); return row ? ({ subject: subject.name, ca1Score: row.ca1Score, ca2Score: row.ca2Score, ca3Score: row.ca3Score, ca4Score: row.ca4Score, caScore: row.caScore, examScore: row.examScore, totalScore: row.totalScore, grade: row.grade, position: row.position, attendance: row.attendance }) : ({ subject: subject.name, ca1Score: null, ca2Score: null, ca3Score: null, ca4Score: null, caScore: null, examScore: null, totalScore: null, grade: exemption ? "Not taught" : null, position: null, attendance: null, notTaught: Boolean(exemption) }); });
      const reportTemplate = config.reportSheet || defaultReportSheet();
      const cardTemplate = technicalCollege ? { ...reportTemplate, columns: technicalCollegeResultColumns() } : reportTemplate;
      return res.json({ school: { name: settings.schoolProfile?.name || "St. Joseph's Science and Technical College", abbreviation: settings.schoolProfile?.abbreviation || "SJSTCM", logoUrl: settings.schoolProfile?.logoUrl || "/assets/images/logo.png", motto: settings.schoolProfile?.motto || "", address: cardAddress, phone: settings.schoolProfile?.phone || "", email: settings.schoolProfile?.email || "", principalName: settings.schoolProfile?.principalName || "", principalSignatureUrl: settings.schoolProfile?.principalSignatureUrl || "", receiptFooter: settings.receiptFooter || "" }, student: { studentId: student.studentId, firstName: student.firstName, middleName: student.middleName, lastName: student.lastName, photoUrl: student.photoUrl, dateOfBirth: student.dateOfBirth, gender: student.gender }, class: enrollment.class, department, session: period.session, term, heading: reportTemplate.heading, template: cardTemplate, assessment: config.assessment || defaultSchoolSettings().assessment, assessmentDomains: config.assessmentDomains || [], summary: { average: classSummary?.average ?? null, overallPosition: classSummary?.overallPosition ?? null, positionNumber: classSummary?.positionNumber ?? null, classSize: classSummary?.classSize ?? null }, results: mappedResults });
    } catch { return fail(res, "Unable to load official result card.", 500); }
  });

  app.get("/api/admin/promotions/policy", ...promotionAdmin, async (_req, res) => {
    try { return res.json(await prisma.promotionPolicy.upsert({ where: { id: "default" }, create: { id: "default" }, update: {}, include: { subjectRequirements: true } })); }
    catch { return fail(res, "Unable to load promotion policy.", 500); }
  });
  app.put("/api/admin/promotions/policy", ...promotionAdmin, async (req, res) => {
    const minimumAverage = Number(req.body?.minimumAverage), reason = clean(req.body?.reason), rules = req.body?.subjectRequirements;
    if (!Number.isFinite(minimumAverage) || minimumAverage < 0 || minimumAverage > 100 || reason.length < 4 || !Array.isArray(rules) || rules.some(rule => !clean(rule.subjectId) || !Number.isInteger(Number(rule.minimumScore)) || Number(rule.minimumScore) < 0 || Number(rule.minimumScore) > 100)) return fail(res, "Provide a 0–100 average, valid subject pass scores and a change reason.");
    try {
      const current = await currentSchoolSettings(prisma, req.user.sub), config = JSON.parse(JSON.stringify(current.config));
      config.promotion = { ...config.promotion, minimumAverage, subjectRequirements: rules.map(rule => ({ subjectId: clean(rule.subjectId), minimumScore: Number(rule.minimumScore) })) };
      const invalid = await validateSettingsSection(prisma, "promotion", config.promotion);
      if (invalid) return fail(res, invalid, 400);
      const version = await saveSettingsVersion(prisma, { actorUserId: req.user.sub, section: "promotion", reason, config });
      return res.json({ minimumAverage, subjectRequirements: config.promotion.subjectRequirements, revision: version.revision });
    } catch { return fail(res, "Unable to save promotion policy.", 500); }
  });
  app.get("/api/admin/promotions/candidates", ...promotionAdmin, async (req, res) => {
    const { resultPeriodId, classId } = req.query;
    if (!resultPeriodId || !classId) return fail(res, "Choose a result period and class.");
    try {
      const period = await prisma.resultPeriod.findUnique({ where: { id: String(resultPeriodId) } });
      if (!period) return fail(res, "Result period not found.", 404);
      const [requirements, exemptions, enrollments, submissions, policy, classRow] = await Promise.all([
        prisma.classSubjectRequirement.findMany({ where: { classId: String(classId), sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] } }),
        prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: period.id, requirement: { classId: String(classId) } }, select: { requirement: { select: { subjectId: true } } } }),
        prisma.enrollment.findMany({ where: { classId: String(classId), sessionId: period.sessionId, status: "ENROLLED" }, include: { student: { select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, status: true } } } }),
        prisma.resultSubmission.findMany({ where: { resultPeriodId: String(resultPeriodId), classId: String(classId), status: "APPROVED" }, include: { results: true } }),
        promotionPolicyForPeriod(period),
        prisma.class.findUnique({ where: { id: String(classId) }, select: { id: true, name: true } })
      ]);
      const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId: String(classId), className: classRow?.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
      const excluded = exemptions.map(row => row.requirement.subjectId);
      const required = filterNotOfferedTc1FirstTermRequirements(requirements, { className: classRow?.name, term: period.term, notOfferedSubjectIds }).filter(row => !excluded.includes(row.subjectId)).map(row => row.subjectId), results = submissions.flatMap(submission => submission.results);
      return res.json(enrollments.filter(enrollment => enrollment.student.status !== "INACTIVE").map(enrollment => {
        const applicable = results.filter(row => row.studentId === enrollment.studentId);
        const assessment = assessPromotion({ results: applicable, requiredSubjectIds: required, subjectRequirements: policy.subjectRequirements, minimumAverage: policy.minimumAverage });
        return { enrollmentId: enrollment.id, student: enrollment.student, excludedSubjectIds: excluded, ...assessment };
      }));
    } catch { return fail(res, "Unable to calculate promotion candidates.", 500); }
  });
  app.post("/api/admin/promotions/decisions", ...promotionAdmin, async (req, res) => {
    const { enrollmentId, resultPeriodId, action } = req.body || {}, reason = clean(req.body?.reason);
    if (!enrollmentId || !resultPeriodId || !["APPROVE", "WITHHOLD", "DEFER"].includes(action) || reason.length > 1000) return fail(res, "Choose an enrollment, result period and decision; provide a reason no longer than 1000 characters.");
    try {
      const enrollment = await prisma.enrollment.findUnique({ where: { id: enrollmentId }, include: { student: true, class: true, session: true, departmentAssignments: { include: { department: { select: { name: true } } } } } });
      const period = await prisma.resultPeriod.findUnique({ where: { id: resultPeriodId } });
      if (!enrollment || !period || enrollment.sessionId !== period.sessionId) return fail(res, "Enrollment and approved result period do not match.", 409);
      const policy = await promotionPolicyForPeriod(period);
      if (policy.reviewSettings?.requireReason !== false && reason.length < 4) return fail(res, "A reason of at least four characters is required for this promotion decision.");
      const duplicate = await prisma.promotionDecision.findFirst({ where: { studentId: enrollment.studentId, resultPeriodId, sourceClassId: enrollment.classId } });
      if (duplicate) return fail(res, "A decision already exists for this student and result period.", 409);
      const [requirements, exemptions, classRow] = await Promise.all([
        prisma.classSubjectRequirement.findMany({ where: { classId: enrollment.classId, sessionId: period.sessionId, OR: [{ term: null }, { term: period.term }] } }),
        prisma.resultSubjectExemption.findMany({ where: { resultPeriodId: period.id, requirement: { classId: enrollment.classId } }, select: { requirement: { select: { subjectId: true } } } }),
        prisma.class.findUnique({ where: { id: enrollment.classId }, select: { id: true, name: true } })
      ]);
      const notOfferedSubjectIds = await getNotOfferedTc1SubjectIds(prisma, { classId: enrollment.classId, className: classRow?.name, sessionId: period.sessionId, term: period.term, subjectIds: requirements.map(row => row.subjectId) });
      const submissions = await prisma.resultSubmission.findMany({ where: { resultPeriodId, classId: enrollment.classId, status: "APPROVED" }, include: { results: true } });
      const excluded = exemptions.map(row => row.requirement.subjectId);
      const assessment = assessPromotion({ results: submissions.flatMap(row => row.results).filter(row => row.studentId === enrollment.studentId), requiredSubjectIds: filterNotOfferedTc1FirstTermRequirements(requirements, { className: classRow?.name, term: period.term, notOfferedSubjectIds }).filter(row => !excluded.includes(row.subjectId)).map(row => row.subjectId), subjectRequirements: policy.subjectRequirements, minimumAverage: policy.minimumAverage });
      if (action === "APPROVE" && policy.reviewSettings?.allowOverride === false && assessment.eligibility !== "ELIGIBLE") return fail(res, "This policy does not allow approval when results are ineligible or require review.", 409);
      const data = { studentId: enrollment.studentId, sourceEnrollmentId: enrollment.id, sourceClassId: enrollment.classId, sourceSessionId: enrollment.sessionId, resultPeriodId, action, reason, average: assessment.average, eligibility: assessment.eligibility, decidedByUserId: req.user.sub };
      let targetDepartmentId = "";
      let targetArm = null;
      let targetDepartmentName = "";
      if (action === "APPROVE") {
        const targetClassId = clean(req.body?.targetClassId), targetSessionId = clean(req.body?.targetSessionId);
        if (!targetClassId || !targetSessionId || targetSessionId === enrollment.sessionId) return fail(res, "Approval requires a destination class and a different academic session.");
        data.targetClassId = targetClassId; data.targetSessionId = targetSessionId;
        const targetClass = await prisma.class.findUnique({ where: { id: targetClassId }, select: { id: true, name: true } });
        if (!targetClass) return fail(res, "Destination class was not found.", 404);
        targetDepartmentId = clean(req.body?.targetDepartmentId);
        if (targetDepartmentId) {
          const choice = await validateDepartmentChoice(prisma, { className: targetClass.name, term: "FIRST", departmentId: targetDepartmentId });
          if (choice.error) return fail(res, choice.error);
          targetDepartmentName = choice.department?.name || "";
        }
        if (["TC1", "TC2"].includes(technicalClassKey(targetClass.name))) {
          if (!targetDepartmentName) targetDepartmentName = enrollment.departmentAssignments?.find(item => item.term === "FIRST")?.department?.name || "";
          const assignment = resolveEnrollmentDepartmentArm(targetDepartmentName ? [targetDepartmentName] : []);
          if (assignment.error) return fail(res, `Destination arm cannot be determined safely: ${assignment.error}`, 409);
          targetArm = assignment.arm;
        }
      }
      const decision = await prisma.$transaction(async tx => {
        if (action === "APPROVE") {
          const target = await tx.session.findUnique({ where: { id: data.targetSessionId } });
          const klass = await tx.class.findUnique({ where: { id: data.targetClassId } });
          if (!target || !klass) throw new Error("TARGET_NOT_FOUND");
          const newEnrollment = await tx.enrollment.create({ data: { studentId: enrollment.studentId, classId: data.targetClassId, sessionId: data.targetSessionId, status: "ENROLLED", arm: targetArm } });
          if (targetArm) await tx.enrollmentArmAudit.create({ data: { enrollmentId: newEnrollment.id, previousArm: null, newArm: targetArm, actorUserId: req.user.sub, reason: `Arm derived from destination department: ${targetDepartmentName}.` } });
          if (isTechnicalClass(klass.name)) {
            for (const term of ACADEMIC_TERMS) {
              const sourceDepartmentId = enrollment.departmentAssignments?.find(item => item.term === term)?.departmentId;
              const departmentId = targetDepartmentId || sourceDepartmentId || "";
              const assignmentError = departmentAssignmentError({ className: klass.name, term, departmentId });
              if (assignmentError) throw Object.assign(new Error(assignmentError), { code: "TARGET_DEPARTMENT_REQUIRED" });
              if (departmentId) await saveEnrollmentDepartment(tx, { enrollmentId: newEnrollment.id, term, departmentId, actorUserId: req.user.sub, reason: "Department carried forward during promotion." });
            }
          } else if (targetDepartmentId) throw Object.assign(new Error("Departments can only be assigned to TC enrollments."), { code: "TARGET_DEPARTMENT_INVALID" });
          data.targetEnrollmentId = newEnrollment.id;
          await tx.enrollment.update({ where: { id: enrollment.id }, data: { status: "PROMOTED" } });
        }
        return tx.promotionDecision.create({ data });
      });
      return res.status(201).json({ decision, assessment });
    } catch (error) { return fail(res, error?.code === "P2002" ? "Student already has an enrollment in the destination session." : error?.message === "TARGET_NOT_FOUND" ? "Destination class or session not found." : ["TARGET_DEPARTMENT_REQUIRED", "TARGET_DEPARTMENT_INVALID"].includes(error?.code) ? error.message : "Unable to save promotion decision.", error?.code === "P2002" ? 409 : error?.message === "TARGET_NOT_FOUND" ? 404 : ["TARGET_DEPARTMENT_REQUIRED", "TARGET_DEPARTMENT_INVALID"].includes(error?.code) ? 400 : 500); }
  });
}
