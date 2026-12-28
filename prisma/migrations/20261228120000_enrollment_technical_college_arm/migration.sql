CREATE TYPE "TechnicalCollegeArm" AS ENUM ('A', 'B');

ALTER TABLE "Enrollment"
ADD COLUMN "arm" "TechnicalCollegeArm";

CREATE TABLE "EnrollmentArmAudit" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "previousArm" "TechnicalCollegeArm",
    "newArm" "TechnicalCollegeArm",
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "EnrollmentArmAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "EnrollmentArmAudit_enrollmentId_createdAt_idx"
ON "EnrollmentArmAudit"("enrollmentId", "createdAt");
CREATE INDEX "EnrollmentArmAudit_actorUserId_createdAt_idx"
ON "EnrollmentArmAudit"("actorUserId", "createdAt");

ALTER TABLE "EnrollmentArmAudit"
ADD CONSTRAINT "EnrollmentArmAudit_enrollmentId_fkey"
FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "EnrollmentArmAudit"
ADD CONSTRAINT "EnrollmentArmAudit_actorUserId_fkey"
FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
