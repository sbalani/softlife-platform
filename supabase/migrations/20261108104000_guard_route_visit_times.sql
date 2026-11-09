ALTER TABLE public.operator_route_days
  ADD CONSTRAINT operator_route_days_reminder_window_check CHECK (start_time <= TIME '20:00');

CREATE OR REPLACE FUNCTION public.validate_operator_route_stop_time()
RETURNS TRIGGER
LANGUAGE plpgsql
SET search_path = public
AS $$
DECLARE
  v_day public.operator_route_days%ROWTYPE;
  v_local TIMESTAMP;
  v_utc TIMESTAMPTZ;
BEGIN
  SELECT * INTO v_day FROM public.operator_route_days WHERE id = NEW.route_day_id;
  IF v_day.id IS NULL THEN RAISE EXCEPTION 'Route day not found'; END IF;
  IF extract(epoch FROM v_day.start_time) / 60 + NEW.position * v_day.spacing_minutes > 1200 THEN
    RAISE EXCEPTION 'Every route stop must start by 20:00';
  END IF;
  v_local := NEW.service_date + v_day.start_time + NEW.position * v_day.spacing_minutes * INTERVAL '1 minute';
  v_utc := v_local AT TIME ZONE 'Europe/Madrid';
  IF v_utc AT TIME ZONE 'Europe/Madrid' IS DISTINCT FROM v_local THEN
    RAISE EXCEPTION 'Route stop falls in a daylight-saving time that does not exist in Europe/Madrid';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER operator_route_stops_validate_time
BEFORE INSERT OR UPDATE OF route_day_id, service_date, position ON public.operator_route_stops
FOR EACH ROW EXECUTE FUNCTION public.validate_operator_route_stop_time();
