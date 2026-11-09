import { getApiSession } from "@/lib/auth/api-session";
import { hasMobileCapability } from "@/lib/auth/mobile-authorization";
import { authorizedMobileActionReport } from "@/lib/data/mobile-action-report-access";
import { createServiceClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { modesFromLegacyKind, parseActionReportModes } from "@/lib/action-report-modes";

export const runtime = "nodejs";

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured()) return Response.json({ error: { message: "Not configured" } }, { status: 503 });
  const session = await getApiSession(request);
  if (!session) return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
  if (!hasMobileCapability(session, "action_reports.write")) return Response.json({ error: { message: "Forbidden" } }, { status: 403 });
  const reportId = (await params).id;
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(reportId)) return Response.json({ error: { message: "Not found" } }, { status: 404 });
  const s = await createServiceClient();
  if (!await authorizedMobileActionReport(s, session, reportId)) return Response.json({ error: { message: "Not found" } }, { status: 404 });
  const { data, error } = await s.from("service_action_reports")
    .select("id,client_uuid,machine_id,occurred_at,status,revision,action_kind,action_modes,provenance_status,notes,cleaning_material_used,water_bucket_count,machines(name,display_name),service_action_refill_lines(id,line_number,quantity,inventory_quantity,unit,product_name,observed_lot_code,observed_odoo_lot_id,finished_bottle,left_unfinished_bottle,provenance_status,unresolved_reason),service_action_attachments(id,refill_line_id,kind,stage,caption,mime_type,size_bytes,created_at),service_action_stock_snapshots(id,status,captured_at),service_action_stock_snapshot_jobs(status,total_attempt_count,last_attempt_at,last_error,completed_at),service_action_report_incidents(incidents(id,title,status)),service_action_cash_reconciliations(expected_before_cents,withdrawal_cents,physical_remainder_cents,physical_denomination_counts,discrepancy_cents,discrepancy_reason,status)")
    .eq("id", reportId).maybeSingle();
  if (error) return Response.json({ error: { message: error.message } }, { status: 500 });
  if (!data) return Response.json({ error: { message: "Not found" } }, { status: 404 });
  const row = data as Record<string, unknown>;
  const machine = (Array.isArray(row.machines) ? row.machines[0] : row.machines) as { name: string; display_name: string | null } | null;
  const lines = ((row.service_action_refill_lines as Record<string, unknown>[]) ?? []).sort((a, b) => Number(a.line_number) - Number(b.line_number));
  const incidents = ((row.service_action_report_incidents as { incidents: { id: string; title: string; status: string } | null }[]) ?? []).flatMap((link) => link.incidents ? [link.incidents] : []);
  const snapshotRelation = row.service_action_stock_snapshots as Record<string, unknown> | Record<string, unknown>[] | null;
  const snapshot = Array.isArray(snapshotRelation) ? snapshotRelation[0] : snapshotRelation;
  const jobRelation = row.service_action_stock_snapshot_jobs as Record<string, unknown> | Record<string, unknown>[] | null;
  const job = Array.isArray(jobRelation) ? jobRelation[0] : jobRelation;
  const modes = parseActionReportModes(row.action_modes, row.action_kind) ?? modesFromLegacyKind(row.action_kind);
  const cashRelation = row.service_action_cash_reconciliations as Record<string, unknown> | Record<string, unknown>[] | null;
  const cashbox = Array.isArray(cashRelation) ? cashRelation[0] : cashRelation;
  return Response.json({
    report_id: row.id, client_uuid: row.client_uuid, machine_id: row.machine_id,
    machine_name: machine?.display_name || machine?.name || "Unknown machine",
    occurred_at: row.occurred_at, status: row.status, revision: row.revision,
    action_kind: row.action_kind, action_modes: modes,
    provenance_status: row.provenance_status, notes: row.notes,
    cleaning: { material_used: row.cleaning_material_used, water_buckets: row.water_bucket_count },
    refill_lines: lines.map((line) => ({
      server_line_id: line.id, quantity: line.quantity, inventory_quantity: line.inventory_quantity,
      unit: line.unit, product_name: line.product_name, lot_code: line.observed_lot_code,
      odoo_lot_id: line.observed_odoo_lot_id, finished_bottle: line.finished_bottle,
      left_unfinished_bottle: line.left_unfinished_bottle, provenance_status: line.provenance_status,
      unresolved_reason: line.unresolved_reason,
    })),
    attachments: row.service_action_attachments ?? [], incidents,
    stock_capture: !modes.includes("refill") ? { status: "not_required", attempts: 0, last_attempt_at: null, completed_at: null, error: null, retryable: false }
      : snapshot ? { status: "succeeded", attempts: Number(job?.total_attempt_count ?? 0), last_attempt_at: job?.last_attempt_at ?? null, completed_at: snapshot.captured_at, error: null, retryable: false }
      : { status: job?.status === "failed" ? "failed" : "pending", attempts: Number(job?.total_attempt_count ?? 0), last_attempt_at: job?.last_attempt_at ?? null, completed_at: null, error: job?.last_error ?? null, retryable: job?.status === "failed" },
    incident_ids: incidents.map((incident) => incident.id).sort(),
    cashbox: hasMobileCapability(session, "cashbox.write") && cashbox?.status === "confirmed" ? cashbox : null,
  }, { headers: { "cache-control": "no-store" } });
}
