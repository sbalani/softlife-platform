import { getApiSession } from "@/lib/auth/api-session";
import { hasMobileCapability } from "@/lib/auth/mobile-authorization";
import { getOperatorRoutes } from "@/lib/data/operator-routes";
import { DEFAULT_TZ, ymd } from "@/lib/dates";

export const runtime = "nodejs";

function shiftDay(day: string, amount: number) { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + amount); return date.toISOString().slice(0, 10); }

export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
  if (!hasMobileCapability(session, "route_plan.read")) return Response.json({ error: { message: "Forbidden" } }, { status: 403 });
  const params = new URL(request.url).searchParams;
  const today = ymd(new Date(), DEFAULT_TZ);
  const from = params.get("from") ?? today;
  const to = params.get("to") ?? shiftDay(from, 13);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)
    || to < from || Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`) > 21 * 86_400_000) {
    return Response.json({ error: { message: "Choose a valid route range of at most 21 days." } }, { status: 400 });
  }
  const operatorId = session.role === "operator" ? session.id : params.get("operator_id") ?? undefined;
  const routes = await getOperatorRoutes(from, to, operatorId);
  return Response.json({ timezone: DEFAULT_TZ, from, to, routes: routes.map((route) => ({
    id: route.id, service_date: route.serviceDate, operator_id: route.operatorId, operator_name: route.operatorName,
    start_time: route.startTime, spacing_minutes: route.spacingMinutes, version: route.version,
    stops: route.stops.map((stop) => ({ id: stop.id, machine_id: stop.machineId, machine_name: stop.machineName,
      position: stop.position, planned_at: stop.plannedAt, notes: stop.notes, completed: stop.completed, report_id: stop.reportId })),
  })) }, { headers: { "cache-control": "no-store" } });
}
