CREATE TABLE IF NOT EXISTS public.auth_session_policies (
  role TEXT PRIMARY KEY CHECK (role IN ('student', 'admin', 'super_admin')),
  access_token_seconds INTEGER NOT NULL DEFAULT 900 CHECK (access_token_seconds BETWEEN 60 AND 900),
  inactivity_timeout_seconds INTEGER NOT NULL CHECK (inactivity_timeout_seconds BETWEEN 60 AND 2592000),
  max_lifetime_seconds INTEGER NOT NULL CHECK (max_lifetime_seconds BETWEEN 3600 AND 2592000),
  refresh_token_rotation BOOLEAN NOT NULL DEFAULT TRUE CHECK (refresh_token_rotation),
  persistent_login BOOLEAN NOT NULL DEFAULT FALSE,
  device_session_limit INTEGER NOT NULL DEFAULT 5 CHECK (device_session_limit BETWEEN 1 AND 50),
  mfa_required BOOLEAN NOT NULL DEFAULT FALSE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by UUID REFERENCES public.users(id) ON DELETE SET NULL
);

INSERT INTO public.auth_session_policies (
  role,
  access_token_seconds,
  inactivity_timeout_seconds,
  max_lifetime_seconds,
  refresh_token_rotation,
  persistent_login,
  device_session_limit,
  mfa_required
)
VALUES
  ('student', 900, 2592000, 2592000, TRUE, TRUE, 5, FALSE),
  ('admin', 900, 900, 43200, TRUE, FALSE, 3, TRUE),
  ('super_admin', 900, 600, 28800, TRUE, FALSE, 2, TRUE)
ON CONFLICT (role) DO NOTHING;

ALTER TABLE public.sessions
  ADD COLUMN IF NOT EXISTS absolute_expires_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS device_id TEXT,
  ADD COLUMN IF NOT EXISTS platform TEXT,
  ADD COLUMN IF NOT EXISTS persistent_login BOOLEAN NOT NULL DEFAULT FALSE;

CREATE OR REPLACE FUNCTION public.create_auth_session_with_limit(
  p_session JSONB,
  p_device_limit INTEGER,
  p_now TIMESTAMPTZ
)
RETURNS public.sessions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  target_user_id UUID := (p_session->>'user_id')::UUID;
  active_count INTEGER;
  sessions_to_revoke TEXT[];
  created_session public.sessions%ROWTYPE;
BEGIN
  IF p_device_limit < 1 OR p_device_limit > 50 THEN
    RAISE EXCEPTION 'Invalid device session limit';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(target_user_id::TEXT));

  SELECT COUNT(*)::INTEGER INTO active_count
  FROM public.sessions
  WHERE user_id = target_user_id
    AND revoked_at IS NULL
    AND expires_at > p_now;

  IF active_count >= p_device_limit THEN
    SELECT ARRAY_AGG(session_id) INTO sessions_to_revoke
    FROM (
      SELECT session_id
      FROM public.sessions
      WHERE user_id = target_user_id
        AND revoked_at IS NULL
        AND expires_at > p_now
      ORDER BY last_activity ASC, login_at ASC
      LIMIT active_count - p_device_limit + 1
    ) oldest;

    UPDATE public.sessions
    SET revoked_at = p_now, expires_at = p_now, is_current = FALSE, updated_at = p_now
    WHERE session_id = ANY(sessions_to_revoke)
      AND user_id = target_user_id
      AND revoked_at IS NULL;

    UPDATE public.refresh_tokens
    SET revoked_at = p_now, updated_at = p_now
    WHERE session_id = ANY(sessions_to_revoke)
      AND revoked_at IS NULL;
  END IF;

  INSERT INTO public.sessions (
    session_id, user_id, device_id, platform, device_name, browser,
    operating_system, ip_address, country, login_at, last_activity,
    expires_at, absolute_expires_at, persistent_login, is_current, mfa_verified, created_at, updated_at
  )
  VALUES (
    p_session->>'session_id',
    target_user_id,
    p_session->>'device_id',
    p_session->>'platform',
    COALESCE(p_session->>'device_name', 'Unknown Device'),
    COALESCE(p_session->>'browser', 'Unknown Browser'),
    COALESCE(p_session->>'operating_system', 'Unknown OS'),
    COALESCE(p_session->>'ip_address', 'Unknown IP'),
    COALESCE(p_session->>'country', ''),
    COALESCE((p_session->>'login_at')::TIMESTAMPTZ, p_now),
    COALESCE((p_session->>'last_activity')::TIMESTAMPTZ, p_now),
    (p_session->>'expires_at')::TIMESTAMPTZ,
    (p_session->>'absolute_expires_at')::TIMESTAMPTZ,
    COALESCE((p_session->>'persistent_login')::BOOLEAN, FALSE),
    COALESCE((p_session->>'is_current')::BOOLEAN, TRUE),
    COALESCE((p_session->>'mfa_verified')::BOOLEAN, FALSE),
    p_now,
    p_now
  )
  RETURNING * INTO created_session;

  INSERT INTO public.refresh_tokens (
    user_id, session_id, token_hash, device_name, browser,
    operating_system, ip_address, country, expires_at, created_at, updated_at
  )
  VALUES (
    target_user_id,
    created_session.session_id,
    p_session->>'refresh_token_hash',
    COALESCE(p_session->>'device_name', 'Unknown Device'),
    COALESCE(p_session->>'browser', 'Unknown Browser'),
    COALESCE(p_session->>'operating_system', 'Unknown OS'),
    COALESCE(p_session->>'ip_address', 'Unknown IP'),
    COALESCE(p_session->>'country', ''),
    (p_session->>'refresh_token_expires_at')::TIMESTAMPTZ,
    p_now,
    p_now
  );

  RETURN created_session;
END;
$$;

REVOKE ALL ON FUNCTION public.create_auth_session_with_limit(JSONB, INTEGER, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_auth_session_with_limit(JSONB, INTEGER, TIMESTAMPTZ) TO service_role;

CREATE INDEX IF NOT EXISTS sessions_user_active_idx
  ON public.sessions (user_id, expires_at DESC)
  WHERE revoked_at IS NULL;

CREATE INDEX IF NOT EXISTS refresh_tokens_session_active_idx
  ON public.refresh_tokens (session_id, expires_at DESC)
  WHERE revoked_at IS NULL;

ALTER TABLE public.auth_session_policies ENABLE ROW LEVEL SECURITY;
REVOKE ALL PRIVILEGES ON TABLE public.auth_session_policies FROM PUBLIC, anon, authenticated;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.auth_session_policies TO service_role;

CREATE OR REPLACE FUNCTION public.rotate_auth_refresh_token(
  p_old_token_hash TEXT,
  p_new_token_hash TEXT,
  p_now TIMESTAMPTZ,
  p_expires_at TIMESTAMPTZ,
  p_token_expires_at TIMESTAMPTZ
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  old_token public.refresh_tokens%ROWTYPE;
  current_session public.sessions%ROWTYPE;
BEGIN
  SELECT * INTO old_token
  FROM public.refresh_tokens
  WHERE token_hash = p_old_token_hash
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('status', 'invalid');
  END IF;

  IF old_token.revoked_at IS NOT NULL THEN
    UPDATE public.sessions
    SET revoked_at = p_now, expires_at = p_now, is_current = FALSE
    WHERE session_id = old_token.session_id AND revoked_at IS NULL;
    UPDATE public.refresh_tokens
    SET revoked_at = COALESCE(revoked_at, p_now)
    WHERE session_id = old_token.session_id;
    RETURN jsonb_build_object(
      'status', 'reused',
      'session_id', old_token.session_id,
      'user_id', old_token.user_id
    );
  END IF;

  IF old_token.expires_at <= p_now OR p_token_expires_at <= p_now THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  SELECT * INTO current_session
  FROM public.sessions
  WHERE session_id = old_token.session_id
  FOR UPDATE;

  IF NOT FOUND
    OR current_session.revoked_at IS NOT NULL
    OR current_session.expires_at <= p_now
    OR (
      current_session.absolute_expires_at IS NOT NULL
      AND current_session.absolute_expires_at <= p_now
    ) THEN
    RETURN jsonb_build_object('status', 'expired');
  END IF;

  UPDATE public.refresh_tokens
  SET revoked_at = p_now, replaced_by = p_new_token_hash, updated_at = p_now
  WHERE id = old_token.id;

  INSERT INTO public.refresh_tokens (
    user_id, session_id, token_hash, device_name, browser,
    operating_system, ip_address, country, expires_at, created_at, updated_at
  )
  VALUES (
    old_token.user_id, old_token.session_id, p_new_token_hash,
    old_token.device_name, old_token.browser, old_token.operating_system,
    old_token.ip_address, old_token.country, p_token_expires_at, p_now, p_now
  );

  UPDATE public.sessions
  SET last_activity = p_now,
      expires_at = p_expires_at,
      is_current = TRUE,
      updated_at = p_now
  WHERE session_id = old_token.session_id;

  RETURN jsonb_build_object(
    'status', 'rotated',
    'session_id', old_token.session_id,
    'user_id', old_token.user_id
  );
END;
$$;

REVOKE ALL ON FUNCTION public.rotate_auth_refresh_token(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.rotate_auth_refresh_token(TEXT, TEXT, TIMESTAMPTZ, TIMESTAMPTZ, TIMESTAMPTZ) TO service_role;
