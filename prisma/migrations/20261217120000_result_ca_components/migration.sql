-- Add four independently stored CA components while retaining legacy aggregates.
ALTER TABLE "StudentSubjectResult"
  ADD COLUMN "ca1Score" INTEGER,
  ADD COLUMN "ca2Score" INTEGER,
  ADD COLUMN "ca3Score" INTEGER,
  ADD COLUMN "ca4Score" INTEGER,
  ADD COLUMN "grade" TEXT,
  ADD COLUMN "position" INTEGER;

ALTER TABLE "StudentSubjectResult"
  ADD CONSTRAINT "StudentSubjectResult_ca1Score_range_check" CHECK ("ca1Score" IS NULL OR "ca1Score" BETWEEN 0 AND 10),
  ADD CONSTRAINT "StudentSubjectResult_ca2Score_range_check" CHECK ("ca2Score" IS NULL OR "ca2Score" BETWEEN 0 AND 10),
  ADD CONSTRAINT "StudentSubjectResult_ca3Score_range_check" CHECK ("ca3Score" IS NULL OR "ca3Score" BETWEEN 0 AND 10),
  ADD CONSTRAINT "StudentSubjectResult_ca4Score_range_check" CHECK ("ca4Score" IS NULL OR "ca4Score" BETWEEN 0 AND 10);
