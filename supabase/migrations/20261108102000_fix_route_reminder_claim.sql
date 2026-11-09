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
  ON CONFLICT ON CONSTRAINT operator_route_reminder_deliveries_route_stop_id_reminder_at_key DO NOTHING;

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

REVOKE ALL ON FUNCTION public.claim_operator_route_reminders(INTEGER) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.claim_operator_route_reminders(INTEGER) TO service_role;
