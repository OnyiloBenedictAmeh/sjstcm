-- Preserve create-request identity across network retries without tying the tombstone to a deletable profile.
CREATE TABLE "StudentCreateRequest" (
    "id" TEXT NOT NULL,
    "actorScope" TEXT NOT NULL,
    "keyHash" CHAR(64) NOT NULL,
    "payloadHash" CHAR(64) NOT NULL,
    "studentRecordId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "StudentCreateRequest_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "StudentCreateRequest_actorScope_keyHash_key"
    ON "StudentCreateRequest"("actorScope", "keyHash");
CREATE INDEX "StudentCreateRequest_studentRecordId_idx"
    ON "StudentCreateRequest"("studentRecordId");
