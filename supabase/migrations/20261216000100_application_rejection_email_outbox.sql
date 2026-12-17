ALTER TABLE public.email_notifications
  DROP CONSTRAINT IF EXISTS email_notifications_notification_type_check;

ALTER TABLE public.email_notifications
  ADD CONSTRAINT email_notifications_notification_type_check CHECK (
    notification_type IN (
      'exam_result',
      'parent_result',
      'student_welcome',
      'password_changed',
      'admin_test',
      'application_rejected'
    )
  );
