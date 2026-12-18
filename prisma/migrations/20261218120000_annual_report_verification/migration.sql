CREATE TABLE "AnnualReportVerification" (
  "id" TEXT NOT NULL,
  "reference" VARCHAR(32) NOT NULL,
  "studentId" TEXT NOT NULL,
  "classId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "sourceResultPeriodIds" JSONB NOT NULL,
  "reportType" VARCHAR(24) NOT NULL DEFAULT 'ANNUAL',
  "status" VARCHAR(16) NOT NULL DEFAULT 'PUBLISHED',
  "publishedById" TEXT NOT NULL,
  "publishedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "invalidatedAt" TIMESTAMP(3),
  "invalidationReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnnualReportVerification_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "AnnualReportVerificationAudit" (
  "id" TEXT NOT NULL,
  "reportId" TEXT NOT NULL,
  "actorUserId" TEXT,
  "action" VARCHAR(16) NOT NULL,
  "reason" TEXT NOT NULL,
  "details" JSONB,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "AnnualReportVerificationAudit_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "AnnualReportVerification_reference_key" ON "AnnualReportVerification"("reference");
CREATE INDEX "AnnualReportVerification_studentId_sessionId_status_idx" ON "AnnualReportVerification"("studentId", "sessionId", "status");
CREATE INDEX "AnnualReportVerificationAudit_reportId_createdAt_idx" ON "AnnualReportVerificationAudit"("reportId", "createdAt");
CREATE INDEX "AnnualReportVerificationAudit_actorUserId_createdAt_idx" ON "AnnualReportVerificationAudit"("actorUserId", "createdAt");
ALTER TABLE "AnnualReportVerification" ADD CONSTRAINT "AnnualReportVerification_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnnualReportVerification" ADD CONSTRAINT "AnnualReportVerification_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnnualReportVerification" ADD CONSTRAINT "AnnualReportVerification_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnnualReportVerification" ADD CONSTRAINT "AnnualReportVerification_publishedById_fkey" FOREIGN KEY ("publishedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnnualReportVerificationAudit" ADD CONSTRAINT "AnnualReportVerificationAudit_reportId_fkey" FOREIGN KEY ("reportId") REFERENCES "AnnualReportVerification"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "AnnualReportVerificationAudit" ADD CONSTRAINT "AnnualReportVerificationAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
