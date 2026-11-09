ALTER TABLE public.service_action_cash_reconciliations
  ADD COLUMN physical_denomination_counts JSONB;

ALTER TABLE public.service_action_cash_reconciliations
  ADD CONSTRAINT service_action_cash_reconciliations_denominations_check CHECK (
    physical_denomination_counts IS NULL OR (
      jsonb_typeof(physical_denomination_counts) = 'object'
      AND physical_denomination_counts ?& ARRAY['200', '100', '50', '20', '10', '5']
      AND physical_denomination_counts - ARRAY['200', '100', '50', '20', '10', '5'] = '{}'::JSONB
      AND (physical_denomination_counts->>'200') ~ '^\d+$'
      AND (physical_denomination_counts->>'100') ~ '^\d+$'
      AND (physical_denomination_counts->>'50') ~ '^\d+$'
      AND (physical_denomination_counts->>'20') ~ '^\d+$'
      AND (physical_denomination_counts->>'10') ~ '^\d+$'
      AND (physical_denomination_counts->>'5') ~ '^\d+$'
    )
  );

CREATE TABLE public.operator_route_days (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  service_date DATE NOT NULL,
  operator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  start_time TIME NOT NULL DEFAULT TIME '10:00',
  spacing_minutes INTEGER NOT NULL DEFAULT 120 CHECK (spacing_minutes BETWEEN 15 AND 240),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version > 0),
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by UUID NOT NULL REFERENCES public.profiles(id) ON DELETE RESTRICT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (operator_id, service_date),
  UNIQUE (id, service_date, operator_id)
);

CREATE TABLE public.operator_route_stops (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  route_day_id UUID NOT NULL,
  service_date DATE NOT NULL,
  operator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  machine_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE RESTRICT,
  position INTEGER NOT NULL CHECK (position >= 0),
  notes TEXT CHECK (notes IS NULL OR char_length(notes) <= 500),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  FOREIGN KEY (route_day_id, service_date, operator_id)
    REFERENCES public.operator_route_days(id, service_date, operator_id) ON DELETE CASCADE,
  UNIQUE (route_day_id, position),
  UNIQUE (route_day_id, machine_id),
  UNIQUE (service_date, machine_id)
);

CREATE INDEX operator_route_days_date_idx ON public.operator_route_days(service_date, operator_id);
CREATE INDEX operator_route_stops_operator_date_idx ON public.operator_route_stops(operator_id, service_date, position);
CREATE INDEX operator_route_stops_machine_date_idx ON public.operator_route_stops(machine_id, service_date);

CREATE TABLE public.operator_route_reminder_deliveries (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  route_stop_id UUID NOT NULL REFERENCES public.operator_route_stops(id) ON DELETE CASCADE,
  operator_id UUID NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  machine_id UUID NOT NULL REFERENCES public.machines(id) ON DELETE CASCADE,
  reminder_at TIMESTAMPTZ NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'sending', 'sent', 'failed', 'skipped')),
  attempts INTEGER NOT NULL DEFAULT 0 CHECK (attempts >= 0),
  claim_token UUID,
  claimed_at TIMESTAMPTZ,
  sent_at TIMESTAMPTZ,
  provider_ids JSONB NOT NULL DEFAULT '[]'::JSONB,
  error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE (route_stop_id, reminder_at)
);

CREATE INDEX operator_route_reminders_due_idx
  ON public.operator_route_reminder_deliveries(status, reminder_at)
  WHERE status IN ('pending', 'failed', 'sending');

CREATE TABLE public.mobile_ios_releases (
  version TEXT PRIMARY KEY CHECK (version ~ '^\d+(\.\d+){1,3}$'),
  release_notes TEXT,
  app_store_url TEXT NOT NULL,
  published_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  notified_at TIMESTAMPTZ,
  notification_error TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO public.mobile_ios_releases(version, app_store_url, notified_at)
VALUES ('1.0.1', 'https://apps.apple.com/es/app/softlife-haccp/id6798337725', now())
ON CONFLICT (version) DO NOTHING;

ALTER TABLE public.operator_route_days ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_route_stops ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.operator_route_reminder_deliveries ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.mobile_ios_releases ENABLE ROW LEVEL SECURITY;

CREATE POLICY operator_route_days_read ON public.operator_route_days
  FOR SELECT USING (operator_id = auth.uid() OR public.is_current_admin());
CREATE POLICY operator_route_days_admin_write ON public.operator_route_days
  FOR ALL USING (public.is_current_admin()) WITH CHECK (public.is_current_admin());
CREATE POLICY operator_route_stops_read ON public.operator_route_stops
  FOR SELECT USING (operator_id = auth.uid() OR public.is_current_admin());
CREATE POLICY operator_route_stops_admin_write ON public.operator_route_stops
  FOR ALL USING (public.is_current_admin()) WITH CHECK (public.is_current_admin());

REVOKE ALL ON public.operator_route_days, public.operator_route_stops,
  public.operator_route_reminder_deliveries FROM PUBLIC, anon, authenticated;
REVOKE ALL ON public.mobile_ios_releases FROM PUBLIC, anon, authenticated;
GRANT SELECT ON public.operator_route_days, public.operator_route_stops TO authenticated;

CREATE OR REPLACE FUNCTION public.operator_route_machine_access(
  p_operator_id UUID,
  p_machine_id UUID,
  p_at TIMESTAMPTZ
)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.operator_route_stops stop
    JOIN public.machines machine ON machine.id = stop.machine_id AND machine.deployed
    WHERE stop.operator_id = p_operator_id
      AND stop.machine_id = p_machine_id
      AND stop.service_date = (p_at AT TIME ZONE 'Europe/Madrid')::DATE
  )
$$;

CREATE OR REPLACE FUNCTION public.replace_operator_route_day(
  p_actor_id UUID,
  p_operator_id UUID,
  p_service_date DATE,
  p_start_time TIME,
  p_spacing_minutes INTEGER,
  p_stops JSONB,
  p_expected_version INTEGER DEFAULT NULL
)
RETURNS public.operator_route_days
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_day public.operator_route_days%ROWTYPE;
  v_stop JSONB;
  v_position INTEGER := 0;
  v_machine_id UUID;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor_id AND role = 'admin') THEN
    RAISE EXCEPTION 'Admin access required';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_operator_id AND role = 'operator') THEN
    RAISE EXCEPTION 'Operator not found';
  END IF;
  IF p_service_date < (now() AT TIME ZONE 'Europe/Madrid')::DATE - 1
    OR p_service_date > (now() AT TIME ZONE 'Europe/Madrid')::DATE + 90 THEN
    RAISE EXCEPTION 'Route date is outside the editable range';
  END IF;
  IF p_spacing_minutes < 15 OR p_spacing_minutes > 240 THEN RAISE EXCEPTION 'Invalid route spacing'; END IF;
  IF jsonb_typeof(p_stops) <> 'array' OR jsonb_array_length(p_stops) > 50 THEN RAISE EXCEPTION 'Invalid route stops'; END IF;

  SELECT * INTO v_day FROM public.operator_route_days
  WHERE operator_id = p_operator_id AND service_date = p_service_date FOR UPDATE;
  IF v_day.id IS NOT NULL AND p_expected_version IS NOT NULL AND v_day.version <> p_expected_version THEN
    RAISE EXCEPTION 'Route changed since it was loaded';
  END IF;

  IF v_day.id IS NULL THEN
    INSERT INTO public.operator_route_days(service_date, operator_id, start_time, spacing_minutes, created_by)
    VALUES (p_service_date, p_operator_id, p_start_time, p_spacing_minutes, p_actor_id)
    RETURNING * INTO v_day;
  ELSE
    UPDATE public.operator_route_days SET
      start_time = p_start_time,
      spacing_minutes = p_spacing_minutes,
      version = version + 1,
      published_at = now(),
      updated_at = now()
    WHERE id = v_day.id RETURNING * INTO v_day;
    DELETE FROM public.operator_route_stops WHERE route_day_id = v_day.id;
  END IF;

  FOR v_stop IN SELECT value FROM jsonb_array_elements(p_stops)
  LOOP
    BEGIN v_machine_id := (v_stop->>'machine_id')::UUID;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid route machine'; END;
    IF NOT EXISTS (SELECT 1 FROM public.machines WHERE id = v_machine_id AND deployed) THEN
      RAISE EXCEPTION 'Route machine is not deployed';
    END IF;
    INSERT INTO public.operator_route_stops(route_day_id, service_date, operator_id, machine_id, position, notes)
    VALUES (v_day.id, p_service_date, p_operator_id, v_machine_id, v_position, NULLIF(btrim(v_stop->>'notes'), ''));
    v_position := v_position + 1;
  END LOOP;
  UPDATE public.profiles SET scope_version = scope_version + 1 WHERE id = p_operator_id;
  RETURN v_day;
END;
$$;

CREATE OR REPLACE FUNCTION public.claim_operator_route_reminders(p_limit INTEGER DEFAULT 50)
RETURNS TABLE(
  delivery_id UUID,
  route_stop_id UUID,
  operator_id UUID,
  machine_id UUID,
  machine_name TEXT,
  reminder_at TIMESTAMPTZ,
  claim_token UUID,
  push_tokens JSONB
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  INSERT INTO public.operator_route_reminder_deliveries(route_stop_id, operator_id, machine_id, reminder_at)
  SELECT stop.id, stop.operator_id, stop.machine_id, due.reminder_at
  FROM public.operator_route_stops stop
  JOIN public.operator_route_days day ON day.id = stop.route_day_id
  CROSS JOIN LATERAL generate_series(
    ((stop.service_date + day.start_time) AT TIME ZONE 'Europe/Madrid') + (stop.position * day.spacing_minutes) * INTERVAL '1 minute',
    (stop.service_date + TIME '20:00') AT TIME ZONE 'Europe/Madrid',
    INTERVAL '2 hours'
  ) AS due(reminder_at)
  WHERE stop.service_date BETWEEN (now() AT TIME ZONE 'Europe/Madrid')::DATE - 1 AND (now() AT TIME ZONE 'Europe/Madrid')::DATE
    AND due.reminder_at <= now()
    AND due.reminder_at > now() - INTERVAL '10 minutes'
    AND NOT EXISTS (
      SELECT 1 FROM public.service_action_reports report
      WHERE report.machine_id = stop.machine_id AND report.status = 'confirmed'
        AND (report.occurred_at AT TIME ZONE 'Europe/Madrid')::DATE = stop.service_date
    )
  ON CONFLICT (route_stop_id, reminder_at) DO NOTHING;

  RETURN QUERY
  WITH candidates AS (
    SELECT delivery.id
    FROM public.operator_route_reminder_deliveries delivery
    WHERE delivery.reminder_at <= now()
      AND (
        delivery.status IN ('pending', 'failed')
        OR (delivery.status = 'sending' AND delivery.claimed_at < now() - INTERVAL '10 minutes')
      )
      AND delivery.attempts < 5
      AND NOT EXISTS (
        SELECT 1 FROM public.operator_route_stops stop
        JOIN public.service_action_reports report ON report.machine_id = stop.machine_id AND report.status = 'confirmed'
        WHERE stop.id = delivery.route_stop_id
          AND (report.occurred_at AT TIME ZONE 'Europe/Madrid')::DATE = stop.service_date
      )
    ORDER BY delivery.reminder_at
    FOR UPDATE SKIP LOCKED
    LIMIT LEAST(GREATEST(p_limit, 1), 100)
  ), claimed AS (
    UPDATE public.operator_route_reminder_deliveries delivery SET
      status = 'sending', attempts = attempts + 1, claim_token = gen_random_uuid(), claimed_at = now(), updated_at = now(), error = NULL
    FROM candidates WHERE delivery.id = candidates.id
    RETURNING delivery.*
  )
  SELECT claimed.id, claimed.route_stop_id, claimed.operator_id, claimed.machine_id,
    COALESCE(machine.display_name, machine.name), claimed.reminder_at, claimed.claim_token,
    COALESCE((SELECT jsonb_agg(jsonb_build_object('id', token.id, 'token', token.expo_push_token))
      FROM public.mobile_push_tokens token WHERE token.user_id = claimed.operator_id), '[]'::JSONB)
  FROM claimed JOIN public.machines machine ON machine.id = claimed.machine_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.replace_operator_route_schedule_day(
  p_actor_id UUID,
  p_service_date DATE,
  p_routes JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_route JSONB;
  v_stop JSONB;
  v_day public.operator_route_days%ROWTYPE;
  v_operator_id UUID;
  v_machine_id UUID;
  v_position INTEGER;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = p_actor_id AND role = 'admin') THEN RAISE EXCEPTION 'Admin access required'; END IF;
  IF p_service_date < (now() AT TIME ZONE 'Europe/Madrid')::DATE - 1
    OR p_service_date > (now() AT TIME ZONE 'Europe/Madrid')::DATE + 90 THEN RAISE EXCEPTION 'Route date is outside the editable range'; END IF;
  IF jsonb_typeof(p_routes) <> 'array' OR jsonb_array_length(p_routes) > 100 THEN RAISE EXCEPTION 'Invalid routes'; END IF;

  PERFORM 1 FROM public.operator_route_days WHERE service_date = p_service_date FOR UPDATE;
  UPDATE public.profiles SET scope_version = scope_version + 1
  WHERE id IN (SELECT operator_id FROM public.operator_route_days WHERE service_date = p_service_date);
  DELETE FROM public.operator_route_stops WHERE service_date = p_service_date;

  FOR v_route IN SELECT value FROM jsonb_array_elements(p_routes)
  LOOP
    BEGIN v_operator_id := (v_route->>'operator_id')::UUID;
    EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid route operator'; END;
    IF NOT EXISTS (SELECT 1 FROM public.profiles WHERE id = v_operator_id AND role = 'operator') THEN RAISE EXCEPTION 'Operator not found'; END IF;
    IF COALESCE((v_route->>'spacing_minutes')::INTEGER, 0) NOT BETWEEN 15 AND 240 THEN RAISE EXCEPTION 'Invalid route spacing'; END IF;
    IF jsonb_typeof(v_route->'stops') <> 'array' OR jsonb_array_length(v_route->'stops') > 50 THEN RAISE EXCEPTION 'Invalid route stops'; END IF;
    INSERT INTO public.operator_route_days(service_date, operator_id, start_time, spacing_minutes, created_by)
    VALUES (p_service_date, v_operator_id, COALESCE((v_route->>'start_time')::TIME, TIME '10:00'), (v_route->>'spacing_minutes')::INTEGER, p_actor_id)
    ON CONFLICT (operator_id, service_date) DO UPDATE SET start_time = EXCLUDED.start_time,
      spacing_minutes = EXCLUDED.spacing_minutes, version = operator_route_days.version + 1,
      published_at = now(), updated_at = now()
    RETURNING * INTO v_day;
    v_position := 0;
    FOR v_stop IN SELECT value FROM jsonb_array_elements(v_route->'stops')
    LOOP
      BEGIN v_machine_id := (v_stop->>'machine_id')::UUID;
      EXCEPTION WHEN invalid_text_representation THEN RAISE EXCEPTION 'Invalid route machine'; END;
      IF NOT EXISTS (SELECT 1 FROM public.machines WHERE id = v_machine_id AND deployed) THEN RAISE EXCEPTION 'Route machine is not deployed'; END IF;
      INSERT INTO public.operator_route_stops(route_day_id, service_date, operator_id, machine_id, position, notes)
      VALUES (v_day.id, p_service_date, v_operator_id, v_machine_id, v_position, NULLIF(btrim(v_stop->>'notes'), ''));
      v_position := v_position + 1;
    END LOOP;
    UPDATE public.profiles SET scope_version = scope_version + 1 WHERE id = v_operator_id;
  END LOOP;
END;
$$;

CREATE OR REPLACE FUNCTION public.complete_operator_route_reminder(
  p_delivery_id UUID, p_claim_token UUID, p_provider_ids JSONB, p_no_device BOOLEAN DEFAULT false
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.operator_route_reminder_deliveries SET
    status = CASE WHEN p_no_device THEN 'skipped' ELSE 'sent' END,
    provider_ids = COALESCE(p_provider_ids, '[]'::JSONB), sent_at = now(), updated_at = now(), claim_token = NULL, claimed_at = NULL
  WHERE id = p_delivery_id AND claim_token = p_claim_token AND status = 'sending';
  IF NOT FOUND THEN RAISE EXCEPTION 'Reminder claim not found'; END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.fail_operator_route_reminder(
  p_delivery_id UUID, p_claim_token UUID, p_error TEXT
)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public AS $$
BEGIN
  UPDATE public.operator_route_reminder_deliveries SET
    status = 'failed', error = left(COALESCE(p_error, 'Unknown delivery error'), 1000), updated_at = now(), claim_token = NULL, claimed_at = NULL
  WHERE id = p_delivery_id AND claim_token = p_claim_token AND status = 'sending';
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_operator_route_reminders_token(p_token TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = vault AS $$
  SELECT length(COALESCE(p_token, '')) >= 32 AND EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name = 'softlife_operator_route_reminders_token' AND decrypted_secret = p_token
  )
$$;

CREATE OR REPLACE FUNCTION public.configure_operator_route_reminders_schedule(p_function_url TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, vault, cron, net AS $$
DECLARE existing_job RECORD; generated_token TEXT; current_token TEXT;
BEGIN
  IF p_function_url !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/operator-route-reminders$' THEN RAISE EXCEPTION 'Invalid route reminder function URL'; END IF;
  SELECT decrypted_secret INTO current_token FROM vault.decrypted_secrets WHERE name = 'softlife_operator_route_reminders_token';
  IF current_token IS NULL THEN
    generated_token := encode(extensions.gen_random_bytes(32), 'hex');
    PERFORM vault.create_secret(generated_token, 'softlife_operator_route_reminders_token', 'Authenticates operator route reminder delivery');
  END IF;
  DELETE FROM vault.secrets WHERE name = 'softlife_operator_route_reminders_function_url';
  PERFORM vault.create_secret(p_function_url, 'softlife_operator_route_reminders_function_url', 'Operator route reminder Edge Function URL');
  FOR existing_job IN SELECT jobid FROM cron.job WHERE jobname = 'softlife-operator-route-reminders' LOOP PERFORM cron.unschedule(existing_job.jobid); END LOOP;
  PERFORM cron.schedule('softlife-operator-route-reminders', '*/5 * * * *', $job$
    SELECT net.http_post(
      url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'softlife_operator_route_reminders_function_url'),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'softlife_operator_route_reminders_token')),
      body := '{}'::jsonb, timeout_milliseconds := 120000
    );
  $job$);
END;
$$;

CREATE OR REPLACE FUNCTION public.verify_mobile_update_notifications_token(p_token TEXT)
RETURNS BOOLEAN LANGUAGE sql STABLE SECURITY DEFINER SET search_path = vault AS $$
  SELECT length(COALESCE(p_token, '')) >= 32 AND EXISTS (
    SELECT 1 FROM vault.decrypted_secrets WHERE name = 'softlife_mobile_update_notifications_token' AND decrypted_secret = p_token
  )
$$;

CREATE OR REPLACE FUNCTION public.configure_mobile_update_notifications_schedule(p_function_url TEXT)
RETURNS VOID LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions, vault, cron, net AS $$
DECLARE existing_job RECORD; generated_token TEXT; current_token TEXT;
BEGIN
  IF p_function_url !~ '^https://[a-z0-9-]+\.supabase\.co/functions/v1/mobile-update-notifications$' THEN RAISE EXCEPTION 'Invalid mobile update function URL'; END IF;
  SELECT decrypted_secret INTO current_token FROM vault.decrypted_secrets WHERE name = 'softlife_mobile_update_notifications_token';
  IF current_token IS NULL THEN
    generated_token := encode(extensions.gen_random_bytes(32), 'hex');
    PERFORM vault.create_secret(generated_token, 'softlife_mobile_update_notifications_token', 'Authenticates mobile update notification delivery');
  END IF;
  DELETE FROM vault.secrets WHERE name = 'softlife_mobile_update_notifications_function_url';
  PERFORM vault.create_secret(p_function_url, 'softlife_mobile_update_notifications_function_url', 'Mobile update notification Edge Function URL');
  FOR existing_job IN SELECT jobid FROM cron.job WHERE jobname = 'softlife-mobile-update-notifications' LOOP PERFORM cron.unschedule(existing_job.jobid); END LOOP;
  PERFORM cron.schedule('softlife-mobile-update-notifications', '17 * * * *', $job$
    SELECT net.http_post(
      url := (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'softlife_mobile_update_notifications_function_url'),
      headers := jsonb_build_object('Content-Type', 'application/json', 'x-cron-token', (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'softlife_mobile_update_notifications_token')),
      body := '{}'::jsonb, timeout_milliseconds := 120000
    );
  $job$);
END;
$$;

CREATE OR REPLACE FUNCTION public.record_action_report_cashbox(
  p_report_id UUID,
  p_actor_id UUID,
  p_cashbox JSONB
)
RETURNS VOID
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
  v_report public.service_action_reports%ROWTYPE;
  v_account public.machine_cash_accounts%ROWTYPE;
  v_existing public.service_action_cash_reconciliations%ROWTYPE;
  v_withdrawal BIGINT;
  v_physical BIGINT;
  v_expected BIGINT;
  v_calculated BIGINT;
  v_discrepancy BIGINT;
  v_reason TEXT;
  v_counts JSONB;
BEGIN
  SELECT * INTO v_existing FROM public.service_action_cash_reconciliations WHERE report_id = p_report_id;
  IF p_cashbox IS NULL THEN
    IF v_existing.status = 'confirmed' THEN RAISE EXCEPTION 'Confirmed cash reconciliation cannot be removed'; END IF;
    DELETE FROM public.service_action_cash_reconciliations WHERE report_id = p_report_id AND status = 'draft';
    RETURN;
  END IF;
  IF jsonb_typeof(p_cashbox) <> 'object' OR COALESCE(p_cashbox->>'withdrawal_cents', '') !~ '^\d+$' THEN
    RAISE EXCEPTION 'Invalid cash reconciliation';
  END IF;
  v_withdrawal := (p_cashbox->>'withdrawal_cents')::BIGINT;
  v_counts := p_cashbox->'physical_denomination_counts';
  IF v_counts IS NOT NULL THEN
    IF jsonb_typeof(v_counts) <> 'object' OR (SELECT count(*) FROM jsonb_object_keys(v_counts)) <> 6
      OR NOT v_counts ?& ARRAY['200', '100', '50', '20', '10', '5']
      OR EXISTS (SELECT 1 FROM jsonb_each_text(v_counts) entry WHERE entry.value !~ '^\d+$')
    THEN RAISE EXCEPTION 'Invalid physical denomination counts'; END IF;
    v_physical := (v_counts->>'200')::BIGINT * 200 + (v_counts->>'100')::BIGINT * 100
      + (v_counts->>'50')::BIGINT * 50 + (v_counts->>'20')::BIGINT * 20
      + (v_counts->>'10')::BIGINT * 10 + (v_counts->>'5')::BIGINT * 5;
    IF v_physical > 9007199254740991 THEN RAISE EXCEPTION 'Cash count is too large'; END IF;
  ELSIF COALESCE(p_cashbox->>'physical_remainder_cents', '') ~ '^\d+$' THEN
    v_physical := (p_cashbox->>'physical_remainder_cents')::BIGINT;
  ELSE
    RAISE EXCEPTION 'Invalid cash reconciliation';
  END IF;
  v_reason := NULLIF(btrim(p_cashbox->>'discrepancy_reason'), '');
  SELECT * INTO v_report FROM public.service_action_reports WHERE id = p_report_id FOR UPDATE;
  IF v_report.id IS NULL OR NOT public.cash_actor_can_access_machine(p_actor_id, v_report.machine_id, v_report.occurred_at) THEN RAISE EXCEPTION 'Cashbox access denied'; END IF;
  SELECT * INTO v_account FROM public.machine_cash_accounts WHERE machine_id = v_report.machine_id AND disabled_at IS NULL FOR UPDATE;
  IF v_account.machine_id IS NULL THEN RAISE EXCEPTION 'Cash tracking is not active for this machine'; END IF;
  IF v_report.occurred_at < v_account.anchor_at THEN RAISE EXCEPTION 'Cash reconciliation predates the latest balance anchor'; END IF;
  IF v_existing.status = 'confirmed' THEN
    IF v_existing.withdrawal_cents IS DISTINCT FROM v_withdrawal OR v_existing.physical_remainder_cents IS DISTINCT FROM v_physical
      OR v_existing.physical_denomination_counts IS DISTINCT FROM v_counts OR v_existing.discrepancy_reason IS DISTINCT FROM v_reason
    THEN RAISE EXCEPTION 'Confirmed cash reconciliation cannot change'; END IF;
    RETURN;
  END IF;
  IF v_report.status = 'draft' THEN
    INSERT INTO public.service_action_cash_reconciliations(report_id, machine_id, tenant_id, status, withdrawal_cents, physical_remainder_cents, physical_denomination_counts, discrepancy_reason, recorded_by)
    VALUES (v_report.id, v_report.machine_id, v_report.tenant_id, 'draft', v_withdrawal, v_physical, v_counts, v_reason, p_actor_id)
    ON CONFLICT (report_id) DO UPDATE SET withdrawal_cents = EXCLUDED.withdrawal_cents,
      physical_remainder_cents = EXCLUDED.physical_remainder_cents, physical_denomination_counts = EXCLUDED.physical_denomination_counts,
      discrepancy_reason = EXCLUDED.discrepancy_reason, recorded_by = EXCLUDED.recorded_by, updated_at = now();
    RETURN;
  END IF;
  v_expected := public.machine_cash_expected_cents(v_report.machine_id, v_report.occurred_at);
  v_calculated := v_expected - v_withdrawal;
  v_discrepancy := v_physical - v_calculated;
  IF abs(v_discrepancy) >= 1000 AND v_reason IS NULL THEN RAISE EXCEPTION 'A reason is required for cash discrepancies of EUR 10 or more'; END IF;
  INSERT INTO public.service_action_cash_reconciliations(report_id, machine_id, tenant_id, status, expected_before_cents, withdrawal_cents,
    calculated_remainder_cents, physical_remainder_cents, physical_denomination_counts, discrepancy_cents, discrepancy_reason,
    period_started_at, period_ended_at, recorded_by, confirmed_at)
  VALUES (v_report.id, v_report.machine_id, v_report.tenant_id, 'confirmed', v_expected, v_withdrawal,
    v_calculated, v_physical, v_counts, v_discrepancy, v_reason, v_account.anchor_at, v_report.occurred_at, p_actor_id, now())
  ON CONFLICT (report_id) DO UPDATE SET status = EXCLUDED.status, expected_before_cents = EXCLUDED.expected_before_cents,
    withdrawal_cents = EXCLUDED.withdrawal_cents, calculated_remainder_cents = EXCLUDED.calculated_remainder_cents,
    physical_remainder_cents = EXCLUDED.physical_remainder_cents, physical_denomination_counts = EXCLUDED.physical_denomination_counts,
    discrepancy_cents = EXCLUDED.discrepancy_cents, discrepancy_reason = EXCLUDED.discrepancy_reason,
    period_started_at = EXCLUDED.period_started_at, period_ended_at = EXCLUDED.period_ended_at,
    recorded_by = EXCLUDED.recorded_by, confirmed_at = EXCLUDED.confirmed_at, updated_at = now();
  INSERT INTO public.service_action_cash_orders(report_id, order_id, order_time, contribution_cents, source_snapshot)
  SELECT v_report.id, projection.order_id, projection.order_time, projection.contribution_cents, projection.source_snapshot
  FROM public.machine_cash_order_projections projection WHERE projection.machine_id = v_report.machine_id
    AND projection.order_time > v_account.anchor_at AND projection.order_time <= v_report.occurred_at;
  IF v_withdrawal <> 0 THEN
    INSERT INTO public.machine_cash_ledger(machine_id, entry_type, amount_cents, occurred_at, actor_id, report_id, reference_key, metadata)
    VALUES (v_report.machine_id, 'withdrawal', -v_withdrawal, v_report.occurred_at, p_actor_id, v_report.id,
      'report:' || v_report.id || ':withdrawal', jsonb_build_object('expected_before_cents', v_expected));
  END IF;
  INSERT INTO public.machine_cash_ledger(machine_id, entry_type, amount_cents, occurred_at, actor_id, report_id, reference_key, metadata)
  VALUES (v_report.machine_id, 'count_adjustment', v_discrepancy, v_report.occurred_at, p_actor_id, v_report.id,
    'report:' || v_report.id || ':count', jsonb_build_object('calculated_remainder_cents', v_calculated, 'physical_remainder_cents', v_physical, 'physical_denomination_counts', v_counts, 'reason', v_reason));
  UPDATE public.machine_cash_accounts SET anchor_at = v_report.occurred_at, anchor_balance_cents = v_physical,
    last_collection_at = CASE WHEN v_withdrawal > 0 THEN v_report.occurred_at ELSE last_collection_at END, updated_at = now()
  WHERE machine_id = v_report.machine_id;
  UPDATE public.machine_cash_alerts SET resolved_at = now(), resolution_source = 'reconciliation'
  WHERE machine_id = v_report.machine_id AND alert_type = 'collection_overdue' AND resolved_at IS NULL;
  IF abs(v_discrepancy) >= 1000 THEN
    INSERT INTO public.machine_cash_alerts(machine_id, alert_type, severity, title, message, reconciliation_report_id)
    VALUES (v_report.machine_id, 'discrepancy', CASE WHEN abs(v_discrepancy) >= 5000 THEN 'critical' ELSE 'warning' END,
      'Cash count discrepancy', 'The physical cash count differs from the expected balance by EUR ' || to_char(abs(v_discrepancy) / 100.0, 'FM999999990.00') || '.', v_report.id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.cash_actor_can_access_machine(p_actor_id UUID, p_machine_id UUID, p_at TIMESTAMPTZ DEFAULT now())
RETURNS BOOLEAN LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = public AS $$
DECLARE
  v_profile public.profiles%ROWTYPE;
  v_day DATE := (p_at AT TIME ZONE 'Europe/Madrid')::DATE;
  v_today DATE := (now() AT TIME ZONE 'Europe/Madrid')::DATE;
BEGIN
  SELECT * INTO v_profile FROM public.profiles WHERE id = p_actor_id;
  IF v_profile.id IS NULL THEN RETURN false; END IF;
  IF v_profile.role = 'admin' THEN RETURN true; END IF;
  IF NOT v_profile.cash_access THEN RETURN false; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.machines WHERE id = p_machine_id AND deployed AND cash_tracking_enabled) THEN RETURN false; END IF;
  IF v_profile.role = 'operator' THEN
    RETURN (
      EXISTS (SELECT 1 FROM public.user_machine_assignments assignment WHERE assignment.user_id = p_actor_id AND assignment.machine_id = p_machine_id
        AND assignment.start_date <= v_day AND (assignment.end_date IS NULL OR assignment.end_date >= v_day))
      OR public.operator_route_machine_access(p_actor_id, p_machine_id, p_at)
    ) AND (
      EXISTS (SELECT 1 FROM public.user_machine_assignments assignment WHERE assignment.user_id = p_actor_id AND assignment.machine_id = p_machine_id
        AND assignment.start_date <= v_today AND (assignment.end_date IS NULL OR assignment.end_date >= v_today))
      OR v_day = v_today
    );
  END IF;
  RETURN v_profile.tenant_id IS NOT NULL AND public.current_machine_franchisee(p_machine_id, v_day) = v_profile.tenant_id
    AND public.current_machine_franchisee(p_machine_id, v_today) = v_profile.tenant_id;
END;
$$;

REVOKE ALL ON FUNCTION public.operator_route_machine_access(UUID, UUID, TIMESTAMPTZ) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.replace_operator_route_day(UUID, UUID, DATE, TIME, INTEGER, JSONB, INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.claim_operator_route_reminders(INTEGER) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.replace_operator_route_schedule_day(UUID, DATE, JSONB) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.complete_operator_route_reminder(UUID, UUID, JSONB, BOOLEAN) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fail_operator_route_reminder(UUID, UUID, TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_operator_route_reminders_token(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configure_operator_route_reminders_schedule(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.verify_mobile_update_notifications_token(TEXT) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.configure_mobile_update_notifications_schedule(TEXT) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.operator_route_machine_access(UUID, UUID, TIMESTAMPTZ) TO service_role;
GRANT EXECUTE ON FUNCTION public.replace_operator_route_day(UUID, UUID, DATE, TIME, INTEGER, JSONB, INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.claim_operator_route_reminders(INTEGER) TO service_role;
GRANT EXECUTE ON FUNCTION public.replace_operator_route_schedule_day(UUID, DATE, JSONB) TO service_role;
GRANT EXECUTE ON FUNCTION public.complete_operator_route_reminder(UUID, UUID, JSONB, BOOLEAN) TO service_role;
GRANT EXECUTE ON FUNCTION public.fail_operator_route_reminder(UUID, UUID, TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_operator_route_reminders_token(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.configure_operator_route_reminders_schedule(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.verify_mobile_update_notifications_token(TEXT) TO service_role;
GRANT EXECUTE ON FUNCTION public.configure_mobile_update_notifications_schedule(TEXT) TO service_role;
