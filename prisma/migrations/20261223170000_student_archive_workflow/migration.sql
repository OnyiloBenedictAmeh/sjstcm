CREATE TABLE "StudentArchive" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "canonicalStudentId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "priorStatus" "StudentStatus" NOT NULL,
  "priorAccountActive" BOOLEAN NOT NULL,
  "archivedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "archivedByUserId" TEXT NOT NULL,
  "restoredAt" TIMESTAMP(3),
  "restoredByUserId" TEXT,
  "restoreReason" TEXT,
  CONSTRAINT "StudentArchive_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StudentArchive_studentId_key" ON "StudentArchive"("studentId");
CREATE INDEX "StudentArchive_canonicalStudentId_idx" ON "StudentArchive"("canonicalStudentId");
ALTER TABLE "StudentArchive" ADD CONSTRAINT "StudentArchive_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentArchive" ADD CONSTRAINT "StudentArchive_canonicalStudentId_fkey" FOREIGN KEY ("canonicalStudentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentArchive" ADD CONSTRAINT "StudentArchive_archivedByUserId_fkey" FOREIGN KEY ("archivedByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentArchive" ADD CONSTRAINT "StudentArchive_restoredByUserId_fkey" FOREIGN KEY ("restoredByUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "StudentArchiveAudit" (
  "id" TEXT NOT NULL,
  "studentId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "action" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "StudentArchiveAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "StudentArchiveAudit_studentId_createdAt_idx" ON "StudentArchiveAudit"("studentId", "createdAt");
CREATE INDEX "StudentArchiveAudit_actorUserId_createdAt_idx" ON "StudentArchiveAudit"("actorUserId", "createdAt");
ALTER TABLE "StudentArchiveAudit" ADD CONSTRAINT "StudentArchiveAudit_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentArchiveAudit" ADD CONSTRAINT "StudentArchiveAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
