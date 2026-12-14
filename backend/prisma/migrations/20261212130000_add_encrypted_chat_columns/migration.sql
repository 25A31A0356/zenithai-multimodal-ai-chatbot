-- Add envelope-encryption key column on users and compressed+encrypted BYTEA columns on chat tables.
ALTER TABLE "users" ADD COLUMN "encryptedDek" BYTEA;

ALTER TABLE "conversations" ADD COLUMN "titleEncrypted" BYTEA;

ALTER TABLE "messages"
  ADD COLUMN "contentEncrypted" BYTEA,
  ADD COLUMN "errorEncrypted" BYTEA;

ALTER TABLE "attachments" ADD COLUMN "originalNameEncrypted" BYTEA;

ALTER TABLE "message_feedback" ADD COLUMN "commentEncrypted" BYTEA;

-- Align conversation pagination index with ORDER BY ("updatedAt" DESC, "id" DESC).
DROP INDEX "conversations_userId_updatedAt_idx";
CREATE INDEX "conversations_userId_updatedAt_id_idx" ON "conversations"("userId", "updatedAt" DESC, "id" DESC);
