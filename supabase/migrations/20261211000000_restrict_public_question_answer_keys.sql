CREATE OR REPLACE VIEW public.questions_public
WITH (security_barrier = true) AS
SELECT
  id,
  question_code,
  class_level,
  subject,
  chapter,
  topic,
  sub_topic,
  text,
  image_url,
  image_alt_text,
  options,
  marks,
  negative_marks,
  difficulty,
  question_type,
  cet_difficulty,
  cet_relevance,
  classification_confidence,
  classification_source,
  source_pdf,
  source_page,
  source_question_number,
  is_active,
  is_previous_year,
  created_at,
  updated_at
FROM public.questions
WHERE is_active = TRUE;

DROP POLICY IF EXISTS "Active questions are viewable" ON public.questions;
REVOKE ALL PRIVILEGES ON TABLE public.questions FROM PUBLIC, anon, authenticated;

REVOKE ALL PRIVILEGES ON TABLE public.questions_public FROM PUBLIC, anon, authenticated;
GRANT SELECT ON TABLE public.questions_public TO anon, authenticated;

NOTIFY pgrst, 'reload schema';
