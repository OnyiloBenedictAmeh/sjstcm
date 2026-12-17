-- Additive tables for result-card payment control and manual promotion review.
CREATE TYPE "ResultCardPaymentStatus" AS ENUM ('CONFIRMED', 'REVERSED');
CREATE TYPE "ResultCardPaymentMethod" AS ENUM ('CASH', 'BANK_DEPOSIT', 'OTHER');
CREATE TYPE "ResultCardPaymentScope" AS ENUM ('PER_TERM', 'PER_SESSION');
CREATE TYPE "PromotionDecisionAction" AS ENUM ('APPROVE', 'WITHHOLD', 'DEFER');

CREATE TABLE "ResultCardSettings" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "price" DECIMAL(10,2) NOT NULL DEFAULT 0,
  "scope" "ResultCardPaymentScope" NOT NULL DEFAULT 'PER_TERM',
  "paymentRequired" BOOLEAN NOT NULL DEFAULT false,
  "schoolAddress" TEXT,
  "updatedByUserId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ResultCardSettings_pkey" PRIMARY KEY ("id")
);
CREATE TABLE "ResultCardPayment" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "term" "AcademicTerm" NOT NULL,
  "amount" DECIMAL(10,2) NOT NULL,
  "method" "ResultCardPaymentMethod" NOT NULL DEFAULT 'CASH',
  "referenceNumber" TEXT NOT NULL,
  "paidAt" TIMESTAMP(3) NOT NULL,
  "status" "ResultCardPaymentStatus" NOT NULL DEFAULT 'CONFIRMED',
  "recordedByUserId" TEXT NOT NULL,
  "reversedAt" TIMESTAMP(3),
  "reverseReason" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ResultCardPayment_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "ResultCardPayment_amount_positive_check" CHECK ("amount" > 0)
);
CREATE UNIQUE INDEX "ResultCardPayment_referenceNumber_key" ON "ResultCardPayment"("referenceNumber");
CREATE INDEX "ResultCardPayment_studentId_sessionId_term_status_idx" ON "ResultCardPayment"("studentId", "sessionId", "term", "status");
ALTER TABLE "ResultCardPayment" ADD CONSTRAINT "ResultCardPayment_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ResultCardPayment" ADD CONSTRAINT "ResultCardPayment_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ResultCardPayment" ADD CONSTRAINT "ResultCardPayment_recordedByUserId_fkey" FOREIGN KEY ("recordedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ResultCardPaymentAudit" (
  "id" TEXT NOT NULL,
  "paymentId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "before" JSONB,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ResultCardPaymentAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ResultCardPaymentAudit_paymentId_createdAt_idx" ON "ResultCardPaymentAudit"("paymentId", "createdAt");
ALTER TABLE "ResultCardPaymentAudit" ADD CONSTRAINT "ResultCardPaymentAudit_paymentId_fkey" FOREIGN KEY ("paymentId") REFERENCES "ResultCardPayment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "ResultCardPaymentAudit" ADD CONSTRAINT "ResultCardPaymentAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "ResultCardSettingsAudit" (
  "id" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "ResultCardSettingsAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "ResultCardSettingsAudit_createdAt_idx" ON "ResultCardSettingsAudit"("createdAt");
ALTER TABLE "ResultCardSettingsAudit" ADD CONSTRAINT "ResultCardSettingsAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PromotionPolicy" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "minimumAverage" DOUBLE PRECISION NOT NULL DEFAULT 40,
  "updatedByUserId" TEXT,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionPolicy_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PromotionPolicy_average_range_check" CHECK ("minimumAverage" BETWEEN 0 AND 100)
);
CREATE TABLE "PromotionSubjectRequirement" (
  "id" TEXT NOT NULL,
  "policyId" TEXT NOT NULL DEFAULT 'default',
  "subjectId" TEXT NOT NULL,
  "minimumScore" INTEGER NOT NULL,
  CONSTRAINT "PromotionSubjectRequirement_pkey" PRIMARY KEY ("id"),
  CONSTRAINT "PromotionSubjectRequirement_score_range_check" CHECK ("minimumScore" BETWEEN 0 AND 100)
);
CREATE UNIQUE INDEX "PromotionSubjectRequirement_policyId_subjectId_key" ON "PromotionSubjectRequirement"("policyId", "subjectId");
ALTER TABLE "PromotionSubjectRequirement" ADD CONSTRAINT "PromotionSubjectRequirement_policyId_fkey" FOREIGN KEY ("policyId") REFERENCES "PromotionPolicy"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "PromotionSubjectRequirement" ADD CONSTRAINT "PromotionSubjectRequirement_subjectId_fkey" FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PromotionPolicyAudit" (
  "id" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionPolicyAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "PromotionPolicyAudit_createdAt_idx" ON "PromotionPolicyAudit"("createdAt");
ALTER TABLE "PromotionPolicyAudit" ADD CONSTRAINT "PromotionPolicyAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PromotionDecision" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "sourceEnrollmentId" TEXT NOT NULL,
  "sourceClassId" TEXT NOT NULL,
  "sourceSessionId" TEXT NOT NULL,
  "resultPeriodId" TEXT NOT NULL,
  "action" "PromotionDecisionAction" NOT NULL,
  "reason" TEXT NOT NULL,
  "average" DOUBLE PRECISION,
  "eligibility" TEXT NOT NULL,
  "targetClassId" TEXT,
  "targetSessionId" TEXT,
  "targetEnrollmentId" TEXT,
  "decidedByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "PromotionDecision_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PromotionDecision_targetEnrollmentId_key" ON "PromotionDecision"("targetEnrollmentId");
CREATE INDEX "PromotionDecision_resultPeriodId_sourceClassId_idx" ON "PromotionDecision"("resultPeriodId", "sourceClassId");
CREATE INDEX "PromotionDecision_studentId_createdAt_idx" ON "PromotionDecision"("studentId", "createdAt");
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_sourceEnrollmentId_fkey" FOREIGN KEY ("sourceEnrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_targetEnrollmentId_fkey" FOREIGN KEY ("targetEnrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_sourceClassId_fkey" FOREIGN KEY ("sourceClassId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_targetClassId_fkey" FOREIGN KEY ("targetClassId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_sourceSessionId_fkey" FOREIGN KEY ("sourceSessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_targetSessionId_fkey" FOREIGN KEY ("targetSessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_resultPeriodId_fkey" FOREIGN KEY ("resultPeriodId") REFERENCES "ResultPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PromotionDecision" ADD CONSTRAINT "PromotionDecision_decidedByUserId_fkey" FOREIGN KEY ("decidedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
