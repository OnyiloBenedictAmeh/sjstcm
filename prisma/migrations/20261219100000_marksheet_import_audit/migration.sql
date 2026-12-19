CREATE TABLE "MarksheetImport" (
    "id" TEXT NOT NULL,
    "fileHash" CHAR(64) NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "classId" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "resultPeriodId" TEXT NOT NULL,
    "subjectIds" JSONB NOT NULL,
    "affectedCount" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "MarksheetImport_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "MarksheetImport_fileHash_key" ON "MarksheetImport"("fileHash");
CREATE INDEX "MarksheetImport_classId_sessionId_resultPeriodId_createdAt_idx" ON "MarksheetImport"("classId", "sessionId", "resultPeriodId", "createdAt");
ALTER TABLE "MarksheetImport" ADD CONSTRAINT "MarksheetImport_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MarksheetImport" ADD CONSTRAINT "MarksheetImport_classId_fkey" FOREIGN KEY ("classId") REFERENCES "Class"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MarksheetImport" ADD CONSTRAINT "MarksheetImport_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "Session"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "MarksheetImport" ADD CONSTRAINT "MarksheetImport_resultPeriodId_fkey" FOREIGN KEY ("resultPeriodId") REFERENCES "ResultPeriod"("id") ON DELETE RESTRICT ON UPDATE CASCADE;