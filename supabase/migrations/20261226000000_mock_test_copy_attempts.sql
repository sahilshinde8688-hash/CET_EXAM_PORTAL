ALTER TABLE public.mock_test_fullscreen_events
  DROP CONSTRAINT IF EXISTS mock_test_fullscreen_events_reason_check;

ALTER TABLE public.mock_test_fullscreen_events
  ADD CONSTRAINT mock_test_fullscreen_events_reason_check
  CHECK (reason IN (
    'copy_detected',
    'app_background',
    'app_foreground',
    'system_ui_visible',
    'screenshot_detected',
    'screen_recording_detected',
    'screen_recording_stopped',
    'network_disconnected',
    'network_reconnected',
    'unexpected_exam_exit'
  ));

CREATE OR REPLACE FUNCTION public.record_mock_test_integrity_event(
  p_event_id UUID,
  p_attempt_id UUID,
  p_student_id UUID,
  p_reason TEXT,
  p_occurred_at TIMESTAMPTZ,
  p_answers JSONB,
  p_student_name TEXT,
  p_exam_name TEXT,
  p_branch TEXT
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  attempt_row public.mock_test_attempts;
  assignment_row public.mock_test_assignments;
  event_row public.mock_test_fullscreen_events;
  existing_event public.mock_test_fullscreen_events;
  violation_count INTEGER;
  event_violation_number INTEGER;
  outside_seconds_value INTEGER := 0;
  outside_total INTEGER := 0;
  is_violation BOOLEAN;
  is_auto_submitted BOOLEAN := FALSE;
  current_status TEXT;
BEGIN
  IF p_event_id IS NULL OR p_reason NOT IN (
    'copy_detected',
    'app_background',
    'app_foreground',
    'system_ui_visible',
    'screenshot_detected',
    'screen_recording_detected',
    'screen_recording_stopped',
    'network_disconnected',
    'network_reconnected',
    'unexpected_exam_exit'
  ) THEN
    RAISE EXCEPTION 'Invalid exam integrity event.' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO attempt_row
  FROM public.mock_test_attempts
  WHERE id = p_attempt_id AND student_id = p_student_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Exam attempt not found.' USING ERRCODE = 'P0002';
  END IF;

  SELECT * INTO existing_event
  FROM public.mock_test_fullscreen_events
  WHERE event_id = p_event_id
    AND attempt_id = p_attempt_id
    AND student_id = p_student_id;

  IF FOUND THEN
    SELECT COUNT(*)::INTEGER INTO violation_count
    FROM public.mock_test_fullscreen_events
    WHERE attempt_id = p_attempt_id
      AND reason IN (
        'app_background', 'system_ui_visible', 'screenshot_detected',
        'screen_recording_detected', 'unexpected_exam_exit'
      );
    SELECT * INTO assignment_row
    FROM public.mock_test_assignments
    WHERE id = attempt_row.assignment_id;
    RETURN jsonb_build_object(
      'event', to_jsonb(existing_event),
      'violationCount', violation_count,
      'maxViolations', assignment_row.max_violations,
      'autoSubmitted', attempt_row.auto_submitted_for_policy,
      'outsideExamSeconds', attempt_row.outside_exam_seconds
    );
  END IF;

  IF attempt_row.status <> 'in_progress' AND p_reason <> 'app_foreground' THEN
    RAISE EXCEPTION 'This exam attempt is no longer active.' USING ERRCODE = 'P0001';
  END IF;

  IF p_answers IS NOT NULL
    AND attempt_row.status = 'in_progress'
    AND COALESCE(attempt_row.updated_at, attempt_row.started_at) <= COALESCE(p_occurred_at, NOW()) THEN
    UPDATE public.mock_test_attempts
    SET answers = p_answers,
        time_spent = GREATEST(
          time_spent,
          LEAST(
            (SELECT duration * 60 FROM public.mock_test_assignments WHERE id = attempt_row.assignment_id),
            FLOOR(EXTRACT(EPOCH FROM (NOW() - started_at))::INTEGER)
          )
        )
    WHERE id = p_attempt_id AND status = 'in_progress'
    RETURNING * INTO attempt_row;
  END IF;

  SELECT * INTO assignment_row
  FROM public.mock_test_assignments
  WHERE id = attempt_row.assignment_id;

  is_violation := p_reason IN (
    'app_background', 'system_ui_visible', 'screenshot_detected',
    'screen_recording_detected', 'unexpected_exam_exit'
  );

  IF p_reason = 'app_foreground' THEN
    SELECT GREATEST(
      0,
      LEAST(
        assignment_row.duration * 60,
        FLOOR(EXTRACT(EPOCH FROM (p_occurred_at - background_event.occurred_at)))::INTEGER
      )
    )
      INTO outside_seconds_value
    FROM public.mock_test_fullscreen_events background_event
    WHERE background_event.attempt_id = p_attempt_id
      AND background_event.reason = 'app_background'
      AND NOT EXISTS (
        SELECT 1
        FROM public.mock_test_fullscreen_events foreground_event
        WHERE foreground_event.attempt_id = p_attempt_id
          AND foreground_event.reason = 'app_foreground'
          AND foreground_event.occurred_at >= background_event.occurred_at
      )
    ORDER BY background_event.occurred_at DESC
    LIMIT 1;
    outside_seconds_value := COALESCE(outside_seconds_value, 0);
    outside_total := LEAST(
      assignment_row.duration * 60,
      attempt_row.outside_exam_seconds + outside_seconds_value
    );
    UPDATE public.mock_test_attempts
    SET outside_exam_seconds = outside_total
    WHERE id = p_attempt_id;
  ELSE
    outside_total := attempt_row.outside_exam_seconds;
  END IF;

  SELECT COUNT(*)::INTEGER INTO violation_count
  FROM public.mock_test_fullscreen_events
  WHERE attempt_id = p_attempt_id
    AND reason IN (
      'app_background', 'system_ui_visible', 'screenshot_detected',
      'screen_recording_detected', 'unexpected_exam_exit'
    );

  event_violation_number := CASE WHEN is_violation THEN violation_count + 1 ELSE violation_count END;
  current_status := attempt_row.status;
  is_auto_submitted := is_violation
    AND event_violation_number > COALESCE(assignment_row.max_violations, 3);

  IF is_auto_submitted THEN
    current_status := 'submitted_due_to_policy';
    UPDATE public.mock_test_attempts
    SET status = 'submitted',
        submitted_at = NOW(),
        auto_submitted_for_policy = TRUE,
        time_spent = GREATEST(
          time_spent,
          LEAST(
            assignment_row.duration * 60,
            FLOOR(EXTRACT(EPOCH FROM (NOW() - started_at))::INTEGER)
          )
        )
    WHERE id = p_attempt_id AND status = 'in_progress';
    is_auto_submitted := FOUND;
  END IF;

  INSERT INTO public.mock_test_fullscreen_events (
    event_id, occurred_at, attempt_id, assignment_id, student_id, student_name,
    exam_name, branch, reason, violation_number, outside_seconds,
    exam_status, auto_submitted
  ) VALUES (
    p_event_id, COALESCE(p_occurred_at, NOW()),
    attempt_row.id, attempt_row.assignment_id, attempt_row.student_id,
    LEFT(COALESCE(NULLIF(BTRIM(p_student_name), ''), 'Student'), 100),
    LEFT(COALESCE(NULLIF(BTRIM(p_exam_name), ''), 'Assigned exam'), 200),
    p_branch, p_reason,
    CASE WHEN is_violation THEN event_violation_number ELSE NULL END,
    outside_seconds_value, current_status, is_auto_submitted
  )
  RETURNING * INTO event_row;

  RETURN jsonb_build_object(
    'event', to_jsonb(event_row),
    'violationCount', event_violation_number,
    'maxViolations', COALESCE(assignment_row.max_violations, 3),
    'autoSubmitted', is_auto_submitted,
    'outsideExamSeconds', outside_total
  );
END;
$$;

REVOKE ALL ON FUNCTION public.record_mock_test_integrity_event(UUID, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB, TEXT, TEXT, TEXT)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.record_mock_test_integrity_event(UUID, UUID, UUID, TEXT, TIMESTAMPTZ, JSONB, TEXT, TEXT, TEXT)
  TO service_role;
