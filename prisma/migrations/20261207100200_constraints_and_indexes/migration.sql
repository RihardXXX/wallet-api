-- `user(name:)` looks a user up by name, so the name has to identify one user.
CREATE UNIQUE INDEX "users_name_key" ON "users"("name");

-- Foreign keys used by every read: accounts of a user, transactions of an
-- account in either direction, children of a transaction (holds, refunds).
CREATE INDEX "accounts_user_id_idx" ON "accounts"("user_id");
CREATE INDEX "transactions_account_from_idx" ON "transactions"("account_from");
CREATE INDEX "transactions_account_to_idx" ON "transactions"("account_to");
CREATE INDEX "transactions_parent_id_idx" ON "transactions"("parent_id");

-- New rows take their time from the database clock, the same for every replica.
ALTER TABLE "transactions" ALTER COLUMN "created_at" SET DEFAULT CURRENT_TIMESTAMP;

-- Invariants of a ledger row. Direction is carried by which side is NULL,
-- so the amount itself is always positive.
ALTER TABLE "transactions"
  ADD CONSTRAINT "transactions_amount_positive" CHECK ("amount" > 0),
  ADD CONSTRAINT "transactions_has_account" CHECK ("account_from" IS NOT NULL OR "account_to" IS NOT NULL),
  ADD CONSTRAINT "transactions_distinct_accounts" CHECK ("account_from" IS DISTINCT FROM "account_to");
