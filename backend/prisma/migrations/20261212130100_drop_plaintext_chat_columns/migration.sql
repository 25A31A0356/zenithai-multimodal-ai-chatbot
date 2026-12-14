-- Enforce NOT NULL on encrypted columns and drop legacy plaintext columns.
ALTER TABLE "conversations" ALTER COLUMN "titleEncrypted" SET NOT NULL;
ALTER TABLE "messages" ALTER COLUMN "contentEncrypted" SET NOT NULL;
ALTER TABLE "attachments" ALTER COLUMN "originalNameEncrypted" SET NOT NULL;

ALTER TABLE "conversations" DROP COLUMN "title";
ALTER TABLE "messages"
  DROP COLUMN "content",
  DROP COLUMN "errorMessage";
ALTER TABLE "attachments" DROP COLUMN "originalName";
ALTER TABLE "message_feedback" DROP COLUMN "comment";
