-- Additive schema preparation for term/department curriculum rules and
-- Admin-provisioned student/staff accounts. This migration has not been run.

-- Fail before DDL if existing account/profile links cross the role boundary.
DO $$
BEGIN
    IF EXISTS (
        SELECT 1
        FROM "Student" s
        JOIN "StaffProfile" sp ON sp."userId" = s."userId"
        WHERE s."userId" IS NOT NULL
    ) THEN
        RAISE EXCEPTION 'A User is linked to both Student and StaffProfile; review account links before migration.';
    END IF;

    IF EXISTS (
        SELECT 1
        FROM "Student" s
        JOIN "User" u ON u."id" = s."userId"
        WHERE u."role" NOT IN ('STUDENT'::"UserRole", 'ALUMNI'::"UserRole")
    ) THEN
        RAISE EXCEPTION 'A Student is linked to a non-student-role User; review account links before migration.';
    END IF;
END $$;

-- Preserve existing email logins while allowing managed accounts without an
-- email address; public email-based registration remains an application rule.
ALTER TABLE "User"
    ADD COLUMN "username" TEXT,
    ADD COLUMN "isActive" BOOLEAN NOT NULL DEFAULT TRUE,
    ADD COLUMN "mustChangePassword" BOOLEAN NOT NULL DEFAULT FALSE;

ALTER TABLE "User" ALTER COLUMN "email" DROP NOT NULL;

-- Existing Student.userId and Student.studentId are already unique. Copy the
-- permanent ID only for already-linked profiles; do not create/link accounts.
UPDATE "User" AS u
SET "username" = s."studentId"
FROM "Student" AS s
WHERE s."userId" = u."id";

CREATE UNIQUE INDEX "User_username_key" ON "User"("username");

CREATE TYPE "AccountAuditAction" AS ENUM (
    'ACCOUNT_CREATED',
    'ACCOUNT_LINKED',
    'PASSWORD_RESET',
    'PASSWORD_CHANGED',
    'ACTIVATED',
    'DEACTIVATED'
);

CREATE TABLE "AccountAudit" (
    "id" TEXT NOT NULL,
    "targetUserId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "action" "AccountAuditAction" NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AccountAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "AccountAudit_targetUserId_createdAt_idx"
    ON "AccountAudit"("targetUserId", "createdAt");
CREATE INDEX "AccountAudit_actorUserId_createdAt_idx"
    ON "AccountAudit"("actorUserId", "createdAt");

ALTER TABLE "AccountAudit"
    ADD CONSTRAINT "AccountAudit_targetUserId_fkey"
        FOREIGN KEY ("targetUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "AccountAudit_actorUserId_fkey"
        FOREIGN KEY ("actorUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

-- Existing class/session-only rows keep their scopeKey=LEGACY and null term /
-- department values. New rows use FIRST:COMMON or
-- FIRST:DEPARTMENT:<departmentId> (and equivalent term names).
ALTER TABLE "ClassSubjectRequirement"
    ADD COLUMN "term" "AcademicTerm",
    ADD COLUMN "departmentId" TEXT,
    ADD COLUMN "scopeKey" TEXT NOT NULL DEFAULT 'LEGACY';

DROP INDEX "ClassSubjectRequirement_classId_sessionId_subjectId_key";

ALTER TABLE "ClassSubjectRequirement"
    ADD CONSTRAINT "ClassSubjectRequirement_scope_check"
    CHECK (
        ("term" IS NULL AND "departmentId" IS NULL AND "scopeKey" = 'LEGACY')
        OR
        ("term" IS NOT NULL AND "departmentId" IS NULL
            AND "scopeKey" = ("term"::TEXT || ':COMMON'))
        OR
        ("term" IS NOT NULL AND "departmentId" IS NOT NULL
            AND "scopeKey" = ("term"::TEXT || ':DEPARTMENT:' || "departmentId"))
    ),
    ADD CONSTRAINT "ClassSubjectRequirement_departmentId_fkey"
        FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "ClassSubjectRequirement_classId_sessionId_subjectId_scopeKey_key"
    ON "ClassSubjectRequirement"("classId", "sessionId", "subjectId", "scopeKey");
CREATE INDEX "ClassSubjectRequirement_classId_sessionId_term_idx"
    ON "ClassSubjectRequirement"("classId", "sessionId", "term");
CREATE INDEX "ClassSubjectRequirement_departmentId_idx"
    ON "ClassSubjectRequirement"("departmentId");

-- The enrollment itself supplies student, class, and session identity.
CREATE TABLE "StudentDepartmentAssignment" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "term" "AcademicTerm" NOT NULL,
    "departmentId" TEXT NOT NULL,
    "assignedByUserId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentDepartmentAssignment_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "StudentDepartmentAssignment_enrollmentId_term_key"
    ON "StudentDepartmentAssignment"("enrollmentId", "term");
CREATE UNIQUE INDEX "StudentDepartmentAssignment_enrollmentId_term_departmentId_key"
    ON "StudentDepartmentAssignment"("enrollmentId", "term", "departmentId");
CREATE INDEX "StudentDepartmentAssignment_departmentId_term_idx"
    ON "StudentDepartmentAssignment"("departmentId", "term");

ALTER TABLE "StudentDepartmentAssignment"
    ADD CONSTRAINT "StudentDepartmentAssignment_enrollmentId_fkey"
        FOREIGN KEY ("enrollmentId") REFERENCES "Enrollment"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentDepartmentAssignment_departmentId_fkey"
        FOREIGN KEY ("departmentId") REFERENCES "Department"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentDepartmentAssignment_assignedByUserId_fkey"
        FOREIGN KEY ("assignedByUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

-- This append-only history records both initial assignments and changes.
CREATE TABLE "StudentDepartmentAssignmentAudit" (
    "id" TEXT NOT NULL,
    "assignmentId" TEXT NOT NULL,
    "previousDepartmentId" TEXT,
    "newDepartmentId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentDepartmentAssignmentAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StudentDepartmentAssignmentAudit_assignmentId_createdAt_idx"
    ON "StudentDepartmentAssignmentAudit"("assignmentId", "createdAt");

ALTER TABLE "StudentDepartmentAssignmentAudit"
    ADD CONSTRAINT "StudentDepartmentAssignmentAudit_assignmentId_fkey"
        FOREIGN KEY ("assignmentId") REFERENCES "StudentDepartmentAssignment"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentDepartmentAssignmentAudit_previousDepartmentId_fkey"
        FOREIGN KEY ("previousDepartmentId") REFERENCES "Department"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentDepartmentAssignmentAudit_newDepartmentId_fkey"
        FOREIGN KEY ("newDepartmentId") REFERENCES "Department"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentDepartmentAssignmentAudit_actorUserId_fkey"
        FOREIGN KEY ("actorUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

-- Per-student registration distinguishes registered, dropped, and unoffered
-- subjects for each enrollment term. The application will create registrations
-- from the applicable curriculum before result entry begins.
CREATE TYPE "SubjectRegistrationStatus" AS ENUM ('REGISTERED', 'DROPPED');

CREATE TABLE "StudentSubjectRegistration" (
    "id" TEXT NOT NULL,
    "enrollmentId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "term" "AcademicTerm" NOT NULL,
    "subjectId" TEXT NOT NULL,
    "departmentId" TEXT,
    "scopeKey" TEXT NOT NULL,
    "status" "SubjectRegistrationStatus" NOT NULL DEFAULT 'REGISTERED',
    "registeredByUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "StudentSubjectRegistration_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "StudentSubjectRegistration_scope_check"
        CHECK (
            ("departmentId" IS NULL AND "scopeKey" = ("term"::TEXT || ':COMMON'))
            OR
            ("departmentId" IS NOT NULL AND "scopeKey" = ("term"::TEXT || ':DEPARTMENT:' || "departmentId"))
        )
);

CREATE UNIQUE INDEX "StudentSubjectRegistration_enrollmentId_term_subjectId_key"
    ON "StudentSubjectRegistration"("enrollmentId", "term", "subjectId");
CREATE INDEX "StudentSubjectRegistration_classId_sessionId_term_scopeKey_status_idx"
    ON "StudentSubjectRegistration"("classId", "sessionId", "term", "scopeKey", "status");

ALTER TABLE "StudentSubjectRegistration"
    ADD CONSTRAINT "StudentSubjectRegistration_enrollmentId_studentId_classId_sessionId_fkey"
        FOREIGN KEY ("enrollmentId", "studentId", "classId", "sessionId")
        REFERENCES "Enrollment"("id", "studentId", "classId", "sessionId")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentSubjectRegistration_subjectId_fkey"
        FOREIGN KEY ("subjectId") REFERENCES "Subject"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentSubjectRegistration_classId_sessionId_subjectId_scopeKey_fkey"
        FOREIGN KEY ("classId", "sessionId", "subjectId", "scopeKey")
        REFERENCES "ClassSubjectRequirement"("classId", "sessionId", "subjectId", "scopeKey")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentSubjectRegistration_enrollmentId_term_departmentId_fkey"
        FOREIGN KEY ("enrollmentId", "term", "departmentId")
        REFERENCES "StudentDepartmentAssignment"("enrollmentId", "term", "departmentId")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentSubjectRegistration_registeredByUserId_fkey"
        FOREIGN KEY ("registeredByUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "StudentSubjectRegistrationAudit" (
    "id" TEXT NOT NULL,
    "registrationId" TEXT NOT NULL,
    "previousStatus" "SubjectRegistrationStatus",
    "newStatus" "SubjectRegistrationStatus" NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "reason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentSubjectRegistrationAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StudentSubjectRegistrationAudit_registrationId_createdAt_idx"
    ON "StudentSubjectRegistrationAudit"("registrationId", "createdAt");

ALTER TABLE "StudentSubjectRegistrationAudit"
    ADD CONSTRAINT "StudentSubjectRegistrationAudit_registrationId_fkey"
        FOREIGN KEY ("registrationId") REFERENCES "StudentSubjectRegistration"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE,
    ADD CONSTRAINT "StudentSubjectRegistrationAudit_actorUserId_fkey"
        FOREIGN KEY ("actorUserId") REFERENCES "User"("id")
        ON DELETE RESTRICT ON UPDATE CASCADE;
