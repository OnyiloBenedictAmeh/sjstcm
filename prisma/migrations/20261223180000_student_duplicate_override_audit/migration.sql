CREATE TABLE "StudentDuplicateOverrideAudit" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "matchedStudentIds" JSONB NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudentDuplicateOverrideAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StudentDuplicateOverrideAudit_studentId_createdAt_idx" ON "StudentDuplicateOverrideAudit"("studentId", "createdAt");
CREATE INDEX "StudentDuplicateOverrideAudit_actorUserId_createdAt_idx" ON "StudentDuplicateOverrideAudit"("actorUserId", "createdAt");
ALTER TABLE "StudentDuplicateOverrideAudit" ADD CONSTRAINT "StudentDuplicateOverrideAudit_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentDuplicateOverrideAudit" ADD CONSTRAINT "StudentDuplicateOverrideAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
