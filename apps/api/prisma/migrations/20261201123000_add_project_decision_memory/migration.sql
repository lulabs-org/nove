-- CreateEnum
CREATE TYPE "MemoryCategory" AS ENUM ('DECISION');

-- CreateEnum
CREATE TYPE "MemoryStatus" AS ENUM ('ACTIVE', 'SUPERSEDED');

-- CreateTable
CREATE TABLE "memories" (
    "id" TEXT NOT NULL,
    "org_id" TEXT NOT NULL,
    "target_id" TEXT NOT NULL,
    "topic_key" VARCHAR(100) NOT NULL,
    "category" "MemoryCategory" NOT NULL,
    "content" TEXT NOT NULL,
    "status" "MemoryStatus" NOT NULL DEFAULT 'ACTIVE',
    "source_meeting_id" TEXT NOT NULL,
    "meeting_at" TIMESTAMPTZ(6) NOT NULL,
    "superseded_by_id" TEXT,
    "created_at" TIMESTAMPTZ(6) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "memories_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "memories_source_meeting_id_idx" ON "memories"("source_meeting_id");

-- CreateIndex
CREATE INDEX "memories_superseded_by_id_idx" ON "memories"("superseded_by_id");

-- CreateIndex
CREATE UNIQUE INDEX "uq_memory_meeting_topic" ON "memories"("org_id", "target_id", "category", "topic_key", "source_meeting_id");

-- AddForeignKey
ALTER TABLE "memories" ADD CONSTRAINT "memories_org_id_fkey" FOREIGN KEY ("org_id") REFERENCES "orgs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memories" ADD CONSTRAINT "memories_target_id_fkey" FOREIGN KEY ("target_id") REFERENCES "tracking_targets"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "memories" ADD CONSTRAINT "memories_superseded_by_id_fkey" FOREIGN KEY ("superseded_by_id") REFERENCES "memories"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- A topic can have only one current decision. Historical rows remain queryable.
CREATE UNIQUE INDEX "uq_memory_active_topic"
ON "memories" ("org_id", "target_id", "category", "topic_key")
WHERE "status" = 'ACTIVE';
