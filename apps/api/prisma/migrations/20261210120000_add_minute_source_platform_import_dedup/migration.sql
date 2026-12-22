-- AlterTable
ALTER TABLE "minutes" ADD COLUMN "source_platform" "MeetingPlatform";

-- CreateIndex
CREATE UNIQUE INDEX "uq_minutes_active_source_external_meeting"
  ON "minutes" ("source_platform", "external_id", "meeting_id")
  WHERE "deleted_at" IS NULL
    AND "source_platform" IS NOT NULL
    AND "external_id" IS NOT NULL
    AND "meeting_id" IS NOT NULL;

-- CreateIndex
CREATE INDEX "idx_minutes_source_platform_external_id"
  ON "minutes" ("source_platform", "external_id")
  WHERE "deleted_at" IS NULL
    AND "source_platform" IS NOT NULL
    AND "external_id" IS NOT NULL;
