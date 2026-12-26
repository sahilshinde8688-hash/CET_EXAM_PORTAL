-- Repair tests created before branch ownership was populated, without exposing
-- unassigned tests across branch-admin boundaries.
WITH user_branches AS (
  SELECT
    u.id,
    COALESCE(u.branch_id, b.id) AS branch_id
  FROM public.users u
  LEFT JOIN public.branches b
    ON lower(trim(u.branch)) = lower(b.name)
  WHERE COALESCE(u.branch_id, b.id) IS NOT NULL
),
creator_candidates AS (
  SELECT lower(trim(u.name)) AS creator_key, ub.branch_id
  FROM public.users u
  JOIN user_branches ub ON ub.id = u.id
  WHERE NULLIF(trim(u.name), '') IS NOT NULL

  UNION ALL

  SELECT lower(trim(u.email)) AS creator_key, ub.branch_id
  FROM public.users u
  JOIN user_branches ub ON ub.id = u.id
  WHERE NULLIF(trim(u.email), '') IS NOT NULL
),
unambiguous_creators AS (
  SELECT
    creator_key,
    min(branch_id::text)::uuid AS branch_id
  FROM creator_candidates
  GROUP BY creator_key
  HAVING count(DISTINCT branch_id) = 1
)
UPDATE public.mock_tests t
SET branch_id = c.branch_id
FROM unambiguous_creators c
WHERE t.branch_id IS NULL
  AND lower(trim(t.created_by)) = c.creator_key;
