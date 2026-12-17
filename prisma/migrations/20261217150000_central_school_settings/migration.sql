-- Versioned single-school configuration. Existing singleton Phase 5 settings
-- are retained and synchronized by the application for backwards compatibility.
CREATE TABLE "SchoolSettingsVersion" (
  "id" TEXT NOT NULL,
  "revision" INTEGER NOT NULL,
  "config" JSONB NOT NULL,
  "createdById" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SchoolSettingsVersion_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SchoolSettingsVersion_revision_key" ON "SchoolSettingsVersion"("revision");
CREATE INDEX "SchoolSettingsVersion_createdAt_idx" ON "SchoolSettingsVersion"("createdAt");
ALTER TABLE "SchoolSettingsVersion" ADD CONSTRAINT "SchoolSettingsVersion_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SchoolSettingsCurrent" (
  "id" TEXT NOT NULL DEFAULT 'default',
  "versionId" TEXT NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SchoolSettingsCurrent_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "SchoolSettingsCurrent_versionId_key" ON "SchoolSettingsCurrent"("versionId");
ALTER TABLE "SchoolSettingsCurrent" ADD CONSTRAINT "SchoolSettingsCurrent_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "SchoolSettingsVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE TABLE "SchoolSettingsAudit" (
  "id" TEXT NOT NULL,
  "versionId" TEXT NOT NULL,
  "actorUserId" TEXT NOT NULL,
  "section" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "before" JSONB NOT NULL,
  "after" JSONB NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "SchoolSettingsAudit_pkey" PRIMARY KEY ("id")
);
CREATE INDEX "SchoolSettingsAudit_section_createdAt_idx" ON "SchoolSettingsAudit"("section", "createdAt");
CREATE INDEX "SchoolSettingsAudit_actorUserId_createdAt_idx" ON "SchoolSettingsAudit"("actorUserId", "createdAt");
ALTER TABLE "SchoolSettingsAudit" ADD CONSTRAINT "SchoolSettingsAudit_versionId_fkey" FOREIGN KEY ("versionId") REFERENCES "SchoolSettingsVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "SchoolSettingsAudit" ADD CONSTRAINT "SchoolSettingsAudit_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "ResultPeriod" ADD COLUMN "settingsVersionId" TEXT;
CREATE INDEX "ResultPeriod_settingsVersionId_idx" ON "ResultPeriod"("settingsVersionId");
ALTER TABLE "ResultPeriod" ADD CONSTRAINT "ResultPeriod_settingsVersionId_fkey" FOREIGN KEY ("settingsVersionId") REFERENCES "SchoolSettingsVersion"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
