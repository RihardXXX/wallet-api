-- A client that retries a mutation after a timeout sends the same key again
-- and gets the original transaction back instead of moving money twice.
-- Seeded rows have no key; NULLs do not collide in a unique index.
ALTER TABLE "transactions" ADD COLUMN "idempotency_key" TEXT;

CREATE UNIQUE INDEX "transactions_idempotency_key_key" ON "transactions"("idempotency_key");
