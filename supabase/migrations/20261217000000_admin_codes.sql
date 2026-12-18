ALTER TABLE public.users
ADD COLUMN IF NOT EXISTS admin_code TEXT;

CREATE SEQUENCE IF NOT EXISTS public.admin_code_seq
  AS BIGINT
  START WITH 1
  INCREMENT BY 1
  NO CYCLE;

WITH existing_max AS (
  SELECT COALESCE(MAX(substring(admin_code FROM '^CN-ADM-([0-9]+)$')::BIGINT), 0) AS last_code
  FROM public.users
  WHERE role = 'admin'
),
admins_to_assign AS (
  SELECT
    u.id,
    existing_max.last_code + row_number() OVER (ORDER BY u.created_at ASC NULLS LAST, u.id ASC) AS code_number
  FROM public.users u
  CROSS JOIN existing_max
  WHERE u.role = 'admin'
    AND u.admin_code IS NULL
)
UPDATE public.users u
SET admin_code = 'CN-ADM-' || lpad(
  admins_to_assign.code_number::TEXT,
  GREATEST(4, length(admins_to_assign.code_number::TEXT)),
  '0'
)
FROM admins_to_assign
WHERE u.id = admins_to_assign.id;

CREATE UNIQUE INDEX IF NOT EXISTS users_admin_code_unique_idx
  ON public.users (admin_code)
  WHERE admin_code IS NOT NULL;

SELECT setval(
  'public.admin_code_seq',
  GREATEST(COALESCE(MAX(substring(admin_code FROM '^CN-ADM-([0-9]+)$')::BIGINT), 0), 1),
  COALESCE(MAX(substring(admin_code FROM '^CN-ADM-([0-9]+)$')::BIGINT), 0) > 0
)
FROM public.users
WHERE role = 'admin';

CREATE OR REPLACE FUNCTION public.generate_admin_code()
RETURNS TEXT
LANGUAGE SQL
VOLATILE
SECURITY DEFINER
SET search_path = pg_catalog, public
AS $$
  SELECT 'CN-ADM-' || lpad(
    code_number::TEXT,
    GREATEST(4, length(code_number::TEXT)),
    '0'
  )
  FROM (SELECT nextval('public.admin_code_seq') AS code_number) next_code;
$$;

REVOKE ALL ON FUNCTION public.generate_admin_code() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.generate_admin_code() TO service_role;
