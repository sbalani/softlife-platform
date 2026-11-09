DO $$
DECLARE
  v_invalid_count INTEGER;
BEGIN
  SELECT count(*) INTO v_invalid_count
  FROM public.operator_route_stops stop
  JOIN public.operator_route_days day ON day.id = stop.route_day_id
  CROSS JOIN LATERAL (
    SELECT stop.service_date + day.start_time + stop.position * day.spacing_minutes * INTERVAL '1 minute' AS local_time
  ) planned
  WHERE extract(epoch FROM day.start_time) / 60 + stop.position * day.spacing_minutes > 1200
    OR (planned.local_time AT TIME ZONE 'Europe/Madrid') AT TIME ZONE 'Europe/Madrid' IS DISTINCT FROM planned.local_time;

  IF v_invalid_count > 0 THEN
    RAISE EXCEPTION '% existing route stops fall outside the valid Madrid reminder window', v_invalid_count;
  END IF;
END;
$$;
