-- Carry post-deployment alumni function and visibility hardening forward
-- without changing the already-applied alumni foundation migration.
BEGIN;

CREATE OR REPLACE FUNCTION generate_alumni_id() RETURNS TEXT
LANGUAGE SQL VOLATILE AS $$
  WITH allocated AS (
    SELECT nextval('"alumni_public_id_seq"') AS value
  )
  SELECT 'ALM-' || CASE
    WHEN value < 1000000 THEN lpad(value::text, 6, '0')
    ELSE value::text
  END
  FROM allocated;
$$;

CREATE OR REPLACE FUNCTION generate_former_staff_id() RETURNS TEXT
LANGUAGE SQL VOLATILE AS $$
  WITH allocated AS (
    SELECT nextval('"former_staff_public_id_seq"') AS value
  )
  SELECT 'FST-' || CASE
    WHEN value < 1000000 THEN lpad(value::text, 6, '0')
    ELSE value::text
  END
  FROM allocated;
$$;

-- Do not expose legacy profiles that have not passed verification.
-- This preserves records, IDs, ownership, and every other field.
UPDATE "Alumni"
SET "isPublic" = false
WHERE "verificationStatus" <> 'VERIFIED'
  AND "isPublic" = true;

COMMIT;
