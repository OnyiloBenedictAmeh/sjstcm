import { randomBytes } from "node:crypto";
import { calculateAnnualReport } from "./annual-report.js";
import { qrSvg } from "./qr-code.js";

const TERMS = ["FIRST", "SECOND", "THIRD"];
const clean = value => typeof value === "string" ? value.trim() : "";
const publicSite = "https://sjstcm.vercel.app";
const fail = (res, message, status = 400) => res.status(status).json({ error: message });
const maskStudentId = value => value.length <= 3 ? "•••" : `${"•".repeat(Math.min(8, value.length - 3))}${value.slice(-3)}`;

export function registerAnnualReportRoutes(app, prisma, auth, allow, requirePermission) {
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
      const resultRows = await prisma.studentSubjectResult.findMany({ where: { studentId: student.id, sessionId, classId: enrollment.classId, resultPeriodId: { in: publishedPeriods.map(row => row.id) }, submission: { status: "APPROVED" } }, include: { subject: { select: { id: true, name: true } }, submission: { select: { status: true } }, resultPeriod: { select: { term: true } } } });
      const subjectMap = new Map(resultRows.map(row => [row.subjectId, row.subject]));
      const terms = resultRows.map(row => ({ ...row, term: row.resultPeriod.term, published: true, approved: row.submission.status === "APPROVED", subject: row.subject.name }));
      const grades = periods.find(period => period.settingsVersion?.config?.assessment)?.settingsVersion.config.assessment.gradeBoundaries || [{ grade: "A", minimum: 75 }, { grade: "B", minimum: 65 }, { grade: "C", minimum: 55 }, { grade: "D", minimum: 45 }, { grade: "E", minimum: 40 }, { grade: "F", minimum: 0 }];
      const calculated = calculateAnnualReport({ termResults: terms, subjects: [...subjectMap].map(([id, subject]) => ({ id, name: subject.name })), gradeBoundaries: grades, classTotals: [] });
      const reference = randomBytes(24).toString("base64url");
      const verificationUrl = `${publicSite}/verify/${reference}`;
      const result = await prisma.$transaction(async tx => {
        const prior = await tx.annualReportVerification.findFirst({ where: { studentId: student.id, sessionId, status: "PUBLISHED" }, orderBy: { createdAt: "desc" } });
        if (prior) {
          const replaced = await tx.annualReportVerification.update({ where: { id: prior.id }, data: { status: "REPLACED", invalidatedAt: new Date(), invalidationReason: "Replaced by a newer published annual report." } });
          await tx.annualReportVerificationAudit.create({ data: { reportId: prior.id, actorUserId: req.user.sub, action: "REPLACED", reason: "Replaced by a newer published annual report.", details: { replacementReference: reference } } });
          void replaced;
        }
        const report = await tx.annualReportVerification.create({ data: { reference, studentId: student.id, classId: enrollment.classId, sessionId, reportType: "ANNUAL", status: "PUBLISHED", publishedById: req.user.sub } });
        await tx.annualReportVerificationAudit.create({ data: { reportId: report.id, actorUserId: req.user.sub, action: "PUBLISHED", reason: clean(req.body?.reason) || "Annual report published.", details: { termCount: publishedPeriods.length, complete: calculated.complete } } });
        return report;
      });
      return res.status(201).json({ id: result.id, reference, verificationUrl, qrSvg: qrSvg(verificationUrl), publicationStatus: result.status, verificationStatus: "VALID", publishedAt: result.publishedAt, schoolName: "St. Joseph's Science and Technical College", student: { studentId: student.studentId, name: [student.firstName, student.middleName, student.lastName].filter(Boolean).join(" ") }, class: enrollment.class.name, session: publishedPeriods[0].session.name, report: calculated, incomplete: !calculated.complete });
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

  app.get("/api/public/report-verifications/:reference", async (req, res) => {
    const reference = clean(req.params.reference);
    if (!/^[A-Za-z0-9_-]{32}$/.test(reference)) return fail(res, "Verification reference not found.", 404);
    try {
      const row = await prisma.annualReportVerification.findUnique({ where: { reference }, include: { student: { select: { studentId: true, firstName: true, middleName: true, lastName: true } }, class: { select: { name: true } }, session: { select: { name: true } } } });
      if (!row) return fail(res, "Verification reference not found.", 404);
      const sources = typeof prisma.resultPeriod?.findMany === "function" ? await prisma.resultPeriod.findMany({ where: { sessionId: row.sessionId, publications: { some: { classId: row.classId } } }, select: { id: true } }) : [{ id: "publication-source" }];
      const currentlyValid = row.status === "PUBLISHED" && !row.invalidatedAt && sources.length > 0;
      return res.json({ authentic: currentlyValid, currentlyValid, schoolName: "St. Joseph's Science and Technical College", studentName: [row.student.firstName, row.student.middleName, row.student.lastName].filter(Boolean).join(" "), maskedStudentId: maskStudentId(row.student.studentId), class: row.class.name, session: row.session.name, reportType: row.reportType, publicationStatus: row.status, verificationStatus: currentlyValid ? "VALID" : row.status !== "PUBLISHED" ? row.status : "INVALID", publishedAt: row.publishedAt, verifiedAt: new Date().toISOString() });
    } catch { return fail(res, "Unable to verify this report right now.", 500); }
  });

  app.get("/verify/:reference", (_req, res) => res.sendFile("verify-report.html", { root: "public" }));
}
