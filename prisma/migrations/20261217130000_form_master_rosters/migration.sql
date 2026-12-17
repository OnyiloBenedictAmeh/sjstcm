CREATE TYPE "PendingStudentStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE "FormMasterAssignment" (
  "id" TEXT NOT NULL,
  "staffProfileId" TEXT NOT NULL,
  "classId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "FormMasterAssignment_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "FormMasterAssignment_classId_sessionId_key" ON "FormMasterAssignment"("classId", "sessionId");
CREATE INDEX "FormMasterAssignment_staffProfileId_sessionId_idx" ON "FormMasterAssignment"("staffProfileId", "sessionId");
ALTER TABLE "FormMasterAssignment" ADD CONSTRAINT "FormMasterAssignment_staffProfileId_fkey" FOREIGN KEY ("staffProfileId") REFERENCES "StaffProfile"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FormMasterAssignment" ADD CONSTRAINT "FormMasterAssignment_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "FormMasterAssignment" ADD CONSTRAINT "FormMasterAssignment_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "PendingStudentRegistration" (
  "id" TEXT NOT NULL,
  "identityKey" TEXT,
  "firstName" TEXT NOT NULL,
  "middleName" TEXT,
  "lastName" TEXT NOT NULL,
  "dateOfBirth" TIMESTAMP(3),
  "gender" TEXT,
  "email" TEXT,
  "phone" TEXT,
  "classId" TEXT NOT NULL,
  "sessionId" TEXT NOT NULL,
  "requestedByUserId" TEXT NOT NULL,
  "status" "PendingStudentStatus" NOT NULL DEFAULT 'PENDING',
  "resolvedStudentId" TEXT,
  "reviewedByUserId" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "PendingStudentRegistration_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "PendingStudentRegistration_identityKey_key" ON "PendingStudentRegistration"("identityKey");
CREATE INDEX "PendingStudentRegistration_status_createdAt_idx" ON "PendingStudentRegistration"("status", "createdAt");
CREATE INDEX "PendingStudentRegistration_classId_sessionId_status_idx" ON "PendingStudentRegistration"("classId", "sessionId", "status");
ALTER TABLE "PendingStudentRegistration" ADD CONSTRAINT "PendingStudentRegistration_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PendingStudentRegistration" ADD CONSTRAINT "PendingStudentRegistration_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PendingStudentRegistration" ADD CONSTRAINT "PendingStudentRegistration_requestedByUserId_fkey" FOREIGN KEY ("requestedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PendingStudentRegistration" ADD CONSTRAINT "PendingStudentRegistration_reviewedByUserId_fkey" FOREIGN KEY ("reviewedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "PendingStudentRegistration" ADD CONSTRAINT "PendingStudentRegistration_resolvedStudentId_fkey" FOREIGN KEY ("resolvedStudentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
