CREATE TABLE "Tc1CurriculumSubjectAvailability" (
  "id" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "isOffered" BOOLEAN NOT NULL DEFAULT true,
  "updatedByUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "Tc1CurriculumSubjectAvailability_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tc1CurriculumSubjectAvailability_sessionId_subjectId_key"
  ON "Tc1CurriculumSubjectAvailability"("sessionId", "subjectId");
CREATE INDEX "Tc1CurriculumSubjectAvailability_sessionId_isOffered_idx"
  ON "Tc1CurriculumSubjectAvailability"("sessionId", "isOffered");

ALTER TABLE "Tc1CurriculumSubjectAvailability"
  ADD CONSTRAINT "Tc1CurriculumSubjectAvailability_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Tc1CurriculumSubjectAvailability_subjectId_fkey"
    FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Tc1CurriculumSubjectAvailability_updatedByUserId_fkey"
    FOREIGN KEY ("updatedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "Tc1CurriculumSubjectAvailabilityAudit" (
  "id" TEXT NOT NULL,
  "requestId" VARCHAR(36) NOT NULL,
  "sessionId" TEXT NOT NULL,
  "subjectId" TEXT NOT NULL,
  "previousIsOffered" BOOLEAN NOT NULL,
  "newIsOffered" BOOLEAN NOT NULL,
  "reason" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "Tc1CurriculumSubjectAvailabilityAudit_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "Tc1CurriculumSubjectAvailabilityAudit_requestId_key"
  ON "Tc1CurriculumSubjectAvailabilityAudit"("requestId");
CREATE INDEX "Tc1CurriculumSubjectAvailabilityAudit_sessionId_subjectId_createdAt_idx"
  ON "Tc1CurriculumSubjectAvailabilityAudit"("sessionId", "subjectId", "createdAt");
CREATE INDEX "Tc1CurriculumSubjectAvailabilityAudit_actorUserId_createdAt_idx"
  ON "Tc1CurriculumSubjectAvailabilityAudit"("actorUserId", "createdAt");

ALTER TABLE "Tc1CurriculumSubjectAvailabilityAudit"
  ADD CONSTRAINT "Tc1CurriculumSubjectAvailabilityAudit_sessionId_fkey"
    FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Tc1CurriculumSubjectAvailabilityAudit_subjectId_fkey"
    FOREIGN KEY ("subjectId") REFERENCES "Subject"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "Tc1CurriculumSubjectAvailabilityAudit_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
