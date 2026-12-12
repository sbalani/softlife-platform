-- Contact details are available only on an individual public incident read,
-- and only to platform staff who can access that incident.
CREATE FUNCTION public.mcp_read_public_incident_reporter_contact(p_actor_id UUID, p_incident_id UUID)
RETURNS JSONB
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT jsonb_build_object(
    'reporter_name', submission.reporter_name,
    'phone', submission.phone,
    'email', submission.email,
    'contact_consent', submission.contact_consent
  )
  FROM public.public_incident_submissions submission
  JOIN public.incidents incident ON incident.id = submission.incident_id
  JOIN public.profiles actor ON actor.id = p_actor_id
  WHERE incident.id = p_incident_id
    AND incident.source_kind = 'public'
    AND submission.status = 'submitted'
    AND actor.role IN ('admin', 'operator')
    AND public.incident_actor_can_access(incident.id, p_actor_id);
$$;

REVOKE ALL ON FUNCTION public.mcp_read_public_incident_reporter_contact(UUID, UUID) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.mcp_read_public_incident_reporter_contact(UUID, UUID) TO service_role;
