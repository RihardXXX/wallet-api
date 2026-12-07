-- The seed migration inserts explicit ids, which does not advance the SERIAL
-- sequences: without this the first insert gets id 1 and fails with a
-- duplicate primary key. Move every sequence past the highest existing id.
SELECT setval(pg_get_serial_sequence('"users"', 'id'), COALESCE((SELECT MAX("id") FROM "users"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"accounts"', 'id'), COALESCE((SELECT MAX("id") FROM "accounts"), 0) + 1, false);
SELECT setval(pg_get_serial_sequence('"transactions"', 'id'), COALESCE((SELECT MAX("id") FROM "transactions"), 0) + 1, false);
