-- The init migration declared these keys ON DELETE SET NULL. In a ledger that
-- rewrites history: deleting an account would turn its transfers into
-- external deposits and withdrawals, and deleting a hold would make its
-- capture look like a standalone payment. Refuse such deletes instead.
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_account_from_fkey";
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_account_to_fkey";
ALTER TABLE "transactions" DROP CONSTRAINT "transactions_parent_id_fkey";

ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_from_fkey" FOREIGN KEY ("account_from") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_account_to_fkey" FOREIGN KEY ("account_to") REFERENCES "accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_parent_id_fkey" FOREIGN KEY ("parent_id") REFERENCES "transactions"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
