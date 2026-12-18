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
  const reports = new Map(), audits = [];
  const reportRecord = { id: "report-1", reference: "AbCdEf0123456789abcdefghijklmnop", studentId: "student-1", classId: "class-1", sessionId: "session-1", reportType: "ANNUAL", status: "PUBLISHED", publishedAt: new Date("2026-12-18T10:00:00Z"), invalidatedAt: null };
  const prisma = {
    $transaction: async callback => callback(prisma),
    annualReportVerification: {
      findUnique: async ({ where }) => { const row = [...reports.values()].find(item => where.reference ? item.reference === where.reference : item.id === where.id); return row ? { ...row, student: { studentId: "STUDENT-998877", firstName: "Ada", middleName: null, lastName: "Example" }, class: { name: "JSS 1" }, session: { name: "2026/2027" } } : null; },
      update: async ({ where, data }) => Object.assign(reports.get(where.id), data)
    },
    annualReportVerificationAudit: { create: async ({ data }) => { audits.push(data); return data; } }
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
  for (const key of ["scores", "results", "payment", "login", "email", "phone", "address"]) assert.equal(Object.hasOwn(details, key), false);
  response = await fetch(`${origin}/api/public/report-verifications/BadReference`);
  assert.equal(response.status, 404);
  response = await fetch(`${origin}/api/admin/annual-reports/report-1/revoke`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ reason: "Report withdrawn by school" }) });
  assert.equal(response.status, 200);
  response = await fetch(`${origin}/api/public/report-verifications/${reportRecord.reference}`);
  details = await response.json();
  assert.equal(details.currentlyValid, false);
  assert.equal(details.publicationStatus, "REVOKED");
  assert.equal(audits.at(-1).action, "REVOKED");
});
