CREATE TABLE "StudentProfileAudit" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "changes" JSONB NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "StudentProfileAudit_pkey" PRIMARY KEY ("id")
);

CREATE INDEX "StudentProfileAudit_studentId_createdAt_idx" ON "StudentProfileAudit"("studentId", "createdAt");
CREATE INDEX "StudentProfileAudit_actorUserId_createdAt_idx" ON "StudentProfileAudit"("actorUserId", "createdAt");

ALTER TABLE "StudentProfileAudit" ADD CONSTRAINT "StudentProfileAudit_studentId_fkey"
    FOREIGN KEY ("studentId") REFERENCES "Student"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "StudentProfileAudit" ADD CONSTRAINT "StudentProfileAudit_actorUserId_fkey"
    FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
