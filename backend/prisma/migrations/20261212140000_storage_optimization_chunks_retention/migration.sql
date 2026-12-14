-- Add cold conversation chunks, rolling summary columns, per-user retention TTL, and deduplicated attachment indexes.
ALTER TABLE "user_preferences" ADD COLUMN "retentionDays" INTEGER;

ALTER TABLE "conversations"
  ADD COLUMN "summaryEncrypted" BYTEA,
  ADD COLUMN "summarizedUntilPos" INTEGER NOT NULL DEFAULT -1;

CREATE TABLE "conversation_chunks" (
  "id" UUID NOT NULL,
  "conversationId" UUID NOT NULL,
  "startPos" INTEGER NOT NULL,
  "endPos" INTEGER NOT NULL,
  "messageCount" INTEGER NOT NULL,
  "storageKey" VARCHAR(300) NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

  CONSTRAINT "conversation_chunks_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "conversation_chunks_storageKey_key" ON "conversation_chunks"("storageKey");
CREATE UNIQUE INDEX "conversation_chunks_conversationId_startPos_key" ON "conversation_chunks"("conversationId", "startPos");
CREATE INDEX "conversation_chunks_conversationId_endPos_idx" ON "conversation_chunks"("conversationId", "endPos");

ALTER TABLE "conversation_chunks"
  ADD CONSTRAINT "conversation_chunks_conversationId_fkey"
  FOREIGN KEY ("conversationId") REFERENCES "conversations"("id") ON DELETE CASCADE ON UPDATE CASCADE;

DROP INDEX "attachments_storageKey_key";

ALTER TABLE "attachments"
  ADD COLUMN "chunkId" UUID,
  ADD COLUMN "archivedMessageId" UUID,
  ADD COLUMN "contentHash" CHAR(64);

CREATE INDEX "attachments_chunkId_idx" ON "attachments"("chunkId");
CREATE INDEX "attachments_storageKey_idx" ON "attachments"("storageKey");
CREATE INDEX "attachments_userId_contentHash_idx" ON "attachments"("userId", "contentHash");

ALTER TABLE "attachments"
  ADD CONSTRAINT "attachments_chunkId_fkey"
  FOREIGN KEY ("chunkId") REFERENCES "conversation_chunks"("id") ON DELETE CASCADE ON UPDATE CASCADE;
