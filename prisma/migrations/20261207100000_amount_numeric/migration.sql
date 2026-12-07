-- Money has to be exact. DOUBLE PRECISION cannot represent 0.10 or 0.20,
-- so sums drift (0.1 + 0.2 = 0.30000000000000004). Every seeded amount has
-- at most two decimals, so rounding during the cast loses nothing.
ALTER TABLE "transactions"
  ALTER COLUMN "amount" SET DATA TYPE DECIMAL(18, 2) USING round("amount"::numeric, 2);
