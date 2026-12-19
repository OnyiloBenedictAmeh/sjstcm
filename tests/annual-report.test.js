import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import { createServer } from "node:http";
import { calculateAnnualReport, competitionPosition } from "../server/annual-report.js";
import { qrSvg } from "../server/qr-code.js";
import { registerAnnualReportRoutes } from "../server/annual-report-routes.js";

const boundaries = [{ grade: "A", minimum: 75 }, { grade: "B", minimum: 65 }, { grade: "C", minimum: 55 }, { grade: "D", minimum: 45 }, { grade: "E", minimum: 40 }, { grade: "F", minimum: 0 }];
test("annual calculations omit unpublished work and average only recorded terms", () => {
  const termResults = [
    ...["FIRST", "THIRD"].map((term, i) => ({ term, published: true, approved: true, subjectId: "math", subject: "Math", attendance: "PRESENT", caScore: 35, examScore: 50, totalScore: 85 + i })),
    { term: "SECOND", published: false, approved: true, subjectId: "math", subject: "Math", attendance: "PRESENT", caScore: 30, examScore: 40, totalScore: 70 }
  ];
  const report = calculateAnnualReport({ termResults, subjects: [{ id: "math", name: "Mathematics" }], gradeBoundaries: boundaries });
  assert.equal(report.rows[0].average, 85.5);
  assert.equal(report.rows[0].terms.SECOND, null);
  assert.equal(report.complete, false);
  assert.equal(report.totalMarks, 85.5);
  assert.equal(report.average, 85.5);
});
test("annual ranking uses competition ranking and QR encoder emits a quiet-zone SVG", () => {
  assert.equal(competitionPosition([{ key: "a", average: 90 }, { key: "b", average: 90 }, { key: "c", average: 80 }], "c"), 3);
  const svg = qrSvg("https://sjstcm.vercel.app/verify/AbCdEf0123456789abcdefghijklmnop");
  assert.match(svg, /^<svg /);
  assert.match(svg, /viewBox="0 0 41 41"/);
  assert.match(svg, /aria-label="Report verification QR code"/);
});

test("published reference resolves to safe public details and revocation invalidates it", async t => {
  const reports = new Map(), audits = []; let sourcePublished = true;
  const reportRecord = { id: "report-1", reference: "AbCdEf0123456789abcdefghijklmnop", studentId: "student-1", classId: "class-1", sessionId: "session-1", sourceResultPeriodIds: ["period-1"], reportType: "ANNUAL", status: "PUBLISHED", publishedAt: new Date("2026-12-18T10:00:00Z"), invalidatedAt: null };
  const prisma = {
    $transaction: async callback => callback(prisma),
    annualReportVerification: {
      findUnique: async ({ where }) => { const row = [...reports.values()].find(item => where.reference ? item.reference === where.reference : item.id === where.id); return row ? { ...row, student: { studentId: "STUDENT-998877", firstName: "Ada", middleName: null, lastName: "Example" }, class: { name: "JSS 1" }, session: { name: "2026/2027" } } : null; },
      update: async ({ where, data }) => Object.assign(reports.get(where.id), data)
    },
    annualReportVerificationAudit: {
      findFirst: async ({ where }) => audits.some(item => item.reportId === where.reportId && item.actorUserId === null && item.action === where.action && item.createdAt >= where.createdAt.gte && item.createdAt < where.createdAt.lt) ? { id: "existing-verification-audit" } : null,
      create: async ({ data }) => { const saved = { ...data, createdAt: new Date() }; audits.push(saved); return saved; }
    },
    resultPeriod: { findMany: async () => sourcePublished ? [{ id: "period-1" }] : [] }
  };
  const app = express(); app.use(express.json());
  const auth = (req, _res, next) => { req.user = { sub: "admin-1", role: "ADMIN" }; next(); };
  registerAnnualReportRoutes(app, prisma, auth, () => (_req, _res, next) => next(), () => (_req, _res, next) => next());
  const server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  reports.set(reportRecord.id, reportRecord);
  let response = await fetch(`${origin}/api/public/report-verifications/${reportRecord.reference}`);
  assert.equal(response.status, 200);
  let details = await response.json();
  assert.equal(details.currentlyValid, true);
  assert.equal(details.maskedStudentId, "••••••••877");
  const firstVerificationAudits = audits.filter(event => event.action === "VERIFIED").length;
  response = await fetch(`${origin}/api/public/report-verifications/${reportRecord.reference}`);
  assert.equal(response.status, 200);
  assert.equal(audits.filter(event => event.action === "VERIFIED").length, firstVerificationAudits, "repeated reads in one bucket are aggregated into the existing audit event");
  for (const key of ["scores", "results", "payment", "login", "email", "phone", "address"]) assert.equal(Object.hasOwn(details, key), false);
  response = await fetch(`${origin}/api/public/report-verifications/BadReference`);
  assert.equal(response.status, 404);
  sourcePublished = false;
  response = await fetch(`${origin}/api/public/report-verifications/${reportRecord.reference}`);
  details = await response.json();
  assert.equal(details.currentlyValid, false, "withdrawn source results invalidate the annual report");
  assert.equal(reports.get(reportRecord.id).status, "REVOKED");
  assert.ok(audits.some(event => event.action === "INVALIDATED"));
  const second = { ...reportRecord, id: "report-2", reference: "QwErTy0123456789abcdefghijklmnop", status: "PUBLISHED", invalidatedAt: null };
  reports.set(second.id, second); sourcePublished = true;
  response = await fetch(`${origin}/api/admin/annual-reports/report-2/revoke`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Report withdrawn by school" }) });
  assert.equal(response.status, 200);
  response = await fetch(`${origin}/api/public/report-verifications/${reportRecord.reference}`);
  details = await response.json();
  assert.equal(details.currentlyValid, false);
  assert.equal(details.publicationStatus, "REVOKED");
  assert.ok(audits.some(event => event.action === "REVOKED"));
});

test("public annual report verification is endpoint rate limited", async t => {
  const record = { id: "limited-report", reference: "ZxCvBn0123456789abcdefghijklmnop", status: "PUBLISHED", invalidatedAt: null, studentId: "student", sessionId: "session", classId: "class", sourceResultPeriodIds: ["period"] };
  const prisma = {
    $transaction: async callback => callback(prisma),
    annualReportVerification: { findUnique: async () => ({ ...record, student: { studentId: "ST-123456", firstName: "A", middleName: null, lastName: "B" }, class: { name: "JSS 1" }, session: { name: "2026/2027" } }) },
    annualReportVerificationAudit: { findFirst: async () => ({ id: "sampled" }), create: async () => ({}) },
    resultPeriod: { findMany: async () => [{ id: "period" }] }
  };
  const app = express();
  registerAnnualReportRoutes(app, prisma, (_req, _res, next) => next(), () => (_req, _res, next) => next(), () => (_req, _res, next) => next(), { publicVerificationLimit: 1, publicVerificationWindowMs: 60_000 });
  const server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const url = `http://127.0.0.1:${server.address().port}/api/public/report-verifications/${record.reference}`;
  assert.equal((await fetch(url)).status, 200);
  const limited = await fetch(url);
  assert.equal(limited.status, 429);
  assert.match((await limited.json()).error, /Too many verification checks/);
});

test("Admin publication creates a high entropy reference and live-site QR URL", async t => {
  let saved;
  const termRows = ["FIRST", "SECOND", "THIRD"].map((term, index) => ({ studentId: "student-1", subjectId: "math", subject: { id: "math", name: "Mathematics" }, submission: { status: "APPROVED" }, resultPeriod: { term }, attendance: "PRESENT", caScore: 35, examScore: 50, totalScore: 85 + index }));
  const periods = ["FIRST", "SECOND", "THIRD"].map((term, index) => ({ id: `period-${index + 1}`, term, session: { name: "2026/2027" }, settingsVersion: { config: { assessment: { gradeBoundaries: boundaries } } }, publications: [{ classId: "class-1" }] }));
  const prisma = {
    $transaction: async callback => callback(prisma),
    student: { findUnique: async () => ({ id: "student-1", studentId: "ST-100001", firstName: "Ada", middleName: null, lastName: "Example", enrollments: [{ classId: "class-1", class: { name: "JSS 1" } }] }) },
    resultPeriod: { findMany: async () => periods },
    studentSubjectResult: { findMany: async () => termRows },
    annualReportVerification: {
      findFirst: async () => null,
      create: async ({ data }) => (saved = { id: "annual-1", ...data, publishedAt: new Date("2026-12-18T10:00:00Z") }),
      findUnique: async ({ where }) => where.reference === saved?.reference ? { ...saved, student: { studentId: "ST-100001", firstName: "Ada", middleName: null, lastName: "Example" }, class: { name: "JSS 1" }, session: { name: "2026/2027" } } : null
    },
    annualReportVerificationAudit: { create: async ({ data }) => data }
  };
  const app = express(); app.use(express.json());
  const auth = (req, _res, next) => { req.user = { sub: "admin-1", role: "ADMIN" }; next(); };
  const pass = (_req, _res, next) => next();
  registerAnnualReportRoutes(app, prisma, auth, () => pass, () => pass);
  const server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const response = await fetch(`${origin}/api/admin/annual-reports/publish`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ studentId: "ST-100001", sessionId: "session-1" }) });
  assert.equal(response.status, 201);
  const publication = await response.json();
  assert.match(publication.reference, /^[A-Za-z0-9_-]{32}$/);
  assert.equal(publication.verificationUrl, `https://sjstcm.vercel.app/verify/${publication.reference}`);
  assert.match(publication.qrSvg, /<svg /);
  assert.equal(publication.publicationStatus, "PUBLISHED");
});

test("annual calculations stay unavailable until all three terms are published", async t => {
  const prisma = {
    student: { findUnique: async () => ({ id: "student-1", studentId: "ST-100001", enrollments: [{ classId: "class-1", class: { name: "JSS 1" } }] }) },
    resultPeriod: { findMany: async () => ["FIRST", "SECOND"].map((term, index) => ({ id: `period-${index + 1}`, term, publications: [{ classId: "class-1" }] })) }
  };
  const app = express(); app.use(express.json());
  const auth = (req, _res, next) => { req.user = { sub: "admin-1", role: "ADMIN" }; next(); };
  const pass = (_req, _res, next) => next();
  registerAnnualReportRoutes(app, prisma, auth, () => pass, () => pass);
  const server = createServer(app); await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const response = await fetch(`http://127.0.0.1:${server.address().port}/api/admin/annual-reports/publish`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ studentId: "ST-100001", sessionId: "session-1" }) });
  assert.equal(response.status, 409);
  assert.match((await response.json()).error, /all three term results/i);
});
