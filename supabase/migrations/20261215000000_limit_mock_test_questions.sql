CREATE OR REPLACE FUNCTION public.enforce_mock_test_question_limit()
RETURNS TRIGGER
LANGUAGE plpgsql
AS $$
DECLARE
  section_question_count INTEGER := 0;
BEGIN
  IF jsonb_typeof(NEW.config->'sections') = 'array' THEN
    SELECT COALESCE(SUM(
      CASE
        WHEN jsonb_typeof(section_data->'questionIds') = 'array'
          THEN jsonb_array_length(section_data->'questionIds')
        ELSE 0
      END
    ), 0)
    INTO section_question_count
    FROM jsonb_array_elements(NEW.config->'sections') AS sections(section_data);
  END IF;

  IF COALESCE(NEW.questions, 0) > 200
    OR COALESCE(cardinality(NEW.question_ids), 0) > 200
    OR section_question_count > 200 THEN
    RAISE EXCEPTION 'A mock test cannot contain more than 200 questions.'
      USING ERRCODE = 'check_violation';
  END IF;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS mock_tests_question_limit ON public.mock_tests;
CREATE TRIGGER mock_tests_question_limit
  BEFORE INSERT OR UPDATE OF questions, question_ids, config
  ON public.mock_tests
  FOR EACH ROW
  EXECUTE FUNCTION public.enforce_mock_test_question_limit();
