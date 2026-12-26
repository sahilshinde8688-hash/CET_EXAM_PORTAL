ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS class_level TEXT;

ALTER TABLE public.users
  DROP CONSTRAINT IF EXISTS users_class_level_check;

ALTER TABLE public.users
  ADD CONSTRAINT users_class_level_check
  CHECK (class_level IS NULL OR class_level IN ('Class 11', 'Class 12'));

CREATE INDEX IF NOT EXISTS idx_users_class_level
  ON public.users (class_level);
