import { randomBytes } from "node:crypto";
import rateLimit from "express-rate-limit";
import { calculateAnnualReport } from "./annual-report.js";
import { qrSvg } from "./qr-code.js";

const TERMS = ["FIRST", "SECOND", "THIRD"];
const clean = value => typeof value === "string" ? value.trim() : "";
const publicSite = "https://sjstcm.vercel.app";
const fail = (res, message, status = 400) => res.status(status).json({ error: message });
const maskStudentId = value => value.length <= 3 ? "•••" : `${"•".repeat(Math.min(8, value.length - 3))}${value.slice(-3)}`;

export function registerAnnualReportRoutes(app, prisma, auth, allow, requirePermission, options = {}) {
  const publicVerificationLimiter = rateLimit({
    windowMs: options.publicVerificationWindowMs || 15 * 60 * 1000,
    limit: options.publicVerificationLimit || 60,
    standardHeaders: true,
    legacyHeaders: false,
    handler: (_req, res) => fail(res, "Too many verification checks. Try again later.", 429)
  });
  app.post("/api/admin/annual-reports/publish", auth, allow("ADMIN"), requirePermission("ACADEMICS_MANAGE"), async (req, res) => {
    const studentCode = clean(req.body?.studentId), sessionId = clean(req.body?.sessionId);
    if (!studentCode || !sessionId) return fail(res, "Student ID and academic session are required.");
    try {
      const student = await prisma.student.findUnique({ where: { studentId: studentCode }, select: { id: true, studentId: true, firstName: true, middleName: true, lastName: true, enrollments: { where: { sessionId }, include: { class: true } } } });
      const enrollment = student?.enrollments?.[0];
      if (!student || !enrollment) return fail(res, "Student enrollment was not found for this session.", 404);
      const periods = await prisma.resultPeriod.findMany({ where: { sessionId, term: { in: TERMS } }, include: { session: true, settingsVersion: { select: { config: true } }, publications: { where: { classId: enrollment.classId } } } });
      const publishedPeriods = periods.filter(period => period.publications?.length);
      if (!publishedPeriods.length) return fail(res, "No results have been published for this student.", 409);
      if (publishedPeriods.length !== TERMS.length) return fail(res, "Annual calculations are unavailable until all three term results are published.", 409);
      const resultRows = await prisma.studentSubjectResult.findMany({ where: { studentId: student.id, sessionId, classId: enrollment.classId, resultPeriodId: { in: publishedPeriods.map(row => row.id) }, submission: { status: "APPROVED" } }, include: { subject: { select: { id: true, name: true } }, submission: { select: { status: true } }, resultPeriod: { select: { term: true } } } });
      const subjectMap = new Map(resultRows.map(row => [row.subjectId, row.subject]));
      const terms = resultRows.map(row => ({ ...row, term: row.resultPeriod.term, published: true, approved: row.submission.status === "APPROVED", subject: row.subject.name }));
      const grades = [...publishedPeriods].sort((a, b) => TERMS.indexOf(a.term) - TERMS.indexOf(b.term)).reverse().find(period => period.settingsVersion?.config?.assessment)?.settingsVersion.config.assessment.gradeBoundaries || [{ grade: "A", minimum: 75 }, { grade: "B", minimum: 65 }, { grade: "C", minimum: 55 }, { grade: "D", minimum: 45 }, { grade: "E", minimum: 40 }, { grade: "F", minimum: 0 }];
      const classmates = await prisma.studentSubjectResult.findMany({ where: { sessionId, classId: enrollment.classId, resultPeriodId: { in: publishedPeriods.map(row => row.id) }, submission: { status: "APPROVED" } }, include: { student: { select: { id: true } }, subject: { select: { id: true, name: true } }, submission: { select: { status: true } }, resultPeriod: { select: { term: true } } } });
      const grouped = new Map();
      for (const row of classmates) { if (!grouped.has(row.studentId)) grouped.set(row.studentId, []); grouped.get(row.studentId).push({ ...row, term: row.resultPeriod.term, published: true, approved: row.submission.status === "APPROVED", subject: row.subject.name }); }
      const classTotals = [...grouped].map(([key, rows]) => ({ key, average: calculateAnnualReport({ termResults: rows, subjects: [...new Map(rows.map(row => [row.subjectId, { id: row.subjectId, name: row.subject }])).values()], gradeBoundaries: grades }).average }));
      classTotals.push({ key: "__current__", average: calculateAnnualReport({ termResults: terms, subjects: [...subjectMap].map(([id, subject]) => ({ id, name: subject.name })), gradeBoundaries: grades }).average });
      const calculated = calculateAnnualReport({ termResults: terms, subjects: [...subjectMap].map(([id, subject]) => ({ id, name: subject.name })), gradeBoundaries: grades, classTotals });
      const reference = randomBytes(24).toString("base64url");
      const verificationUrl = `${publicSite}/verify/${reference}`;
      const result = await prisma.$transaction(async tx => {
        const prior = await tx.annualReportVerification.findFirst({ where: { studentId: student.id, sessionId, status: "PUBLISHED" }, orderBy: { createdAt: "desc" } });
        if (prior) {
          const replaced = await tx.annualReportVerification.update({ where: { id: prior.id }, data: { status: "REPLACED", invalidatedAt: new Date(), invalidationReason: "Replaced by a newer published annual report." } });
          await tx.annualReportVerificationAudit.create({ data: { reportId: prior.id, actorUserId: req.user.sub, action: "REPLACED", reason: "Replaced by a newer published annual report.", details: { replacementReference: reference } } });
          void replaced;
        }
        const report = await tx.annualReportVerification.create({ data: { reference, studentId: student.id, classId: enrollment.classId, sessionId, sourceResultPeriodIds: publishedPeriods.map(period => period.id), reportType: "ANNUAL", status: "PUBLISHED", publishedById: req.user.sub } });
        await tx.annualReportVerificationAudit.create({ data: { reportId: report.id, actorUserId: req.user.sub, action: "PUBLISHED", reason: clean(req.body?.reason) || "Annual report published.", details: { termCount: publishedPeriods.length, complete: calculated.complete } } });
        return report;
      });
      const profile = await prisma.schoolSettingsCurrent?.findUnique?.({ where: { id: "default" }, include: { version: { select: { config: true } } } });
      return res.status(201).json({ id: result.id, reference, verificationUrl, qrSvg: qrSvg(verificationUrl), publicationStatus: result.status, verificationStatus: "VALID", publishedAt: result.publishedAt, schoolName: profile?.version?.config?.schoolProfile?.name || "St. Joseph's Science and Technical College", student: { studentId: student.studentId, name: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" ") }, class: enrollment.class.name, session: publishedPeriods[0].session.name, report: calculated, incomplete: !calculated.complete });
    } catch (error) { console.error("ANNUAL REPORT PUBLISH ERROR", error); return fail(res, "Unable to publish annual report.", 500); }
  });

  app.post("/api/admin/annual-reports/:id/revoke", auth, allow("ADMIN"), requirePermission("ACADEMICS_MANAGE"), async (req, res) => {
    const reason = clean(req.body?.reason);
    if (reason.length < 4) return fail(res, "A revocation reason of at least four characters is required.");
    try {
      const changed = await prisma.$transaction(async tx => {
        const report = await tx.annualReportVerification.findUnique({ where: { id: req.params.id } });
        if (!report) return null;
        if (report.status !== "PUBLISHED") return { conflict: true };
        const updated = await tx.annualReportVerification.update({ where: { id: report.id }, data: { status: "REVOKED", invalidatedAt: new Date(), invalidationReason: reason } });
        await tx.annualReportVerificationAudit.create({ data: { reportId: report.id, actorUserId: req.user.sub, action: "REVOKED", reason } });
        return updated;
      });
      if (!changed) return fail(res, "Annual report not found.", 404);
      if (changed.conflict) return fail(res, "Only a currently published report can be revoked.", 409);
      return res.json({ id: changed.id, status: changed.status });
    } catch { return fail(res, "Unable to revoke annual report.", 500); }
  });

  app.get("/api/public/report-verifications/:reference", publicVerificationLimiter, async (req, res) => {
    res.set("Cache-Control", "no-store");
    const reference = clean(req.params.reference);
    if (!/^[A-Za-z0-9_-]{32}$/.test(reference)) return fail(res, "Verification reference not found.", 404);
    try {
      const row = await prisma.annualReportVerification.findUnique({ where: { reference }, include: { student: { select: { studentId: true, firstName: true, middleName: true, lastName: true } }, class: { select: { name: true } }, session: { select: { name: true } } } });
      if (!row) return fail(res, "Verification reference not found.", 404);
      const expectedSources = Array.isArray(row.sourceResultPeriodIds) ? row.sourceResultPeriodIds : null;
      const sources = typeof prisma.resultPeriod?.findMany === "function" ? await prisma.resultPeriod.findMany({ where: { sessionId: row.sessionId, ...(expectedSources ? { id: { in: expectedSources } } : {}), publications: { some: { classId: row.classId } } }, select: { id: true } }) : [{ id: "publication-source" }];
      const sourceWithdrawn = sources.length === 0 || (expectedSources && sources.length !== expectedSources.length);
      if (sourceWithdrawn && row.status === "PUBLISHED" && typeof prisma.$transaction === "function") {
        await prisma.$transaction(async tx => {
          const changed = await tx.annualReportVerification.update({ where: { id: row.id }, data: { status: "REVOKED", invalidatedAt: new Date(), invalidationReason: "A source term publication was withdrawn." } });
          await tx.annualReportVerificationAudit.create({ data: { reportId: row.id, actorUserId: null, action: "INVALIDATED", reason: "A source term publication was withdrawn." } });
          Object.assign(row, changed);
        });
      }
      const currentlyValid = row.status === "PUBLISHED" && !row.invalidatedAt && !sourceWithdrawn;
      const profile = await prisma.schoolSettingsCurrent?.findUnique?.({ where: { id: "default" }, include: { version: { select: { config: true } } } });
      const action = currentlyValid ? "VERIFIED" : "CHECKED_INVALID";
      const now = new Date(), windowStart = new Date(Math.floor(now.getTime() / (15 * 60 * 1000)) * (15 * 60 * 1000)), windowEnd = new Date(windowStart.getTime() + 15 * 60 * 1000);
      try {
        await prisma.$transaction(async tx => {
          const priorCheck = await tx.annualReportVerificationAudit.findFirst({ where: { reportId: row.id, actorUserId: null, action, createdAt: { gte: windowStart, lt: windowEnd } }, select: { id: true } });
          if (!priorCheck) await tx.annualReportVerificationAudit.create({ data: { reportId: row.id, actorUserId: null, action, reason: "Public report verification check (one audit event per report and 15-minute window).", details: { windowStart: windowStart.toISOString(), aggregated: true } } });
        }, { isolationLevel: "Serializable" });
      } catch (error) {
        // A concurrent request may have inserted the same report/window event first.
        if (error?.code !== "P2034") throw error;
      }
      return res.json({ authentic: currentlyValid, currentlyValid, schoolName: profile?.version?.config?.schoolProfile?.name || "St. Joseph's Science and Technical College", studentName: [row.student.firstName, row.student.middleName, row.student.lastName].filter(Boolean).join(" "), maskedStudentId: maskStudentId(row.student.studentId), class: row.class.name, session: row.session.name, reportType: row.reportType, publicationStatus: row.status, verificationStatus: currentlyValid ? "VALID" : row.status !== "PUBLISHED" ? row.status : "INVALID", publishedAt: row.publishedAt, verifiedAt: new Date().toISOString() });
    } catch { return fail(res, "Unable to verify this report right now.", 500); }
  });

  app.get("/verify/:reference", (_req, res) => res.sendFile("verify-report.html", { root: "public" }));
}
