CREATE OR REPLACE FUNCTION public.delete_student_account(p_user_id UUID)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  student_email TEXT;
BEGIN
  SELECT email
  INTO student_email
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN FALSE;
  END IF;

  DELETE FROM public.mock_test_attempts
  WHERE student_id = p_user_id;

  DELETE FROM public.mock_test_assignments
  WHERE cardinality(student_ids) = 1
    AND p_user_id = ANY(student_ids);

  UPDATE public.mock_test_assignments
  SET student_ids = array_remove(student_ids, p_user_id),
      updated_at = NOW()
  WHERE p_user_id = ANY(student_ids);

  DELETE FROM public.email_notifications
  WHERE student_id = p_user_id
     OR lower(recipient_email) = lower(student_email);

  DELETE FROM public.users
  WHERE id = p_user_id;

  RETURN FOUND;
END;
$$;

REVOKE ALL ON FUNCTION public.delete_student_account(UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.delete_student_account(UUID) TO service_role;
