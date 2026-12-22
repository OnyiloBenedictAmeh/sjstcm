CREATE TABLE "StudentContinuation" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "sourceEnrollmentId" TEXT,
    "targetEnrollmentId" TEXT NOT NULL,
    "departmentId" TEXT NOT NULL,
    "transitionDate" TIMESTAMP(3) NOT NULL,
    "reason" TEXT NOT NULL,
    "authorizedByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentContinuation_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StudentContinuation_targetEnrollmentId_key" ON "StudentContinuation"("targetEnrollmentId");
CREATE INDEX "StudentContinuation_studentId_transitionDate_idx" ON "StudentContinuation"("studentId", "transitionDate");
CREATE INDEX "StudentContinuation_departmentId_createdAt_idx" ON "StudentContinuation"("departmentId", "createdAt");

ALTER TABLE "StudentContinuation"
  ADD CONSTRAINT "StudentContinuation_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "StudentContinuation_sourceEnrollmentId_fkey" FOREIGN KEY ("sourceEnrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "StudentContinuation_targetEnrollmentId_fkey" FOREIGN KEY ("targetEnrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "StudentContinuation_departmentId_fkey" FOREIGN KEY ("departmentId") REFERENCES "Department"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
  ADD CONSTRAINT "StudentContinuation_authorizedByUserId_fkey" FOREIGN KEY ("authorizedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;