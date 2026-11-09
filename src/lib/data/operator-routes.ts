import { createServiceClient, isSupabaseConfigured } from "@/lib/supabase/server";
import { DEFAULT_TZ, localDateTimeToUtc, ymd } from "@/lib/dates";

export type OperatorRouteStop = {
  id: string;
  machineId: string;
  machineName: string;
  position: number;
  plannedAt: string;
  notes: string | null;
  completed: boolean;
  reportId: string | null;
};

export type OperatorRouteDay = {
  id: string;
  serviceDate: string;
  operatorId: string;
  operatorName: string;
  startTime: string;
  spacingMinutes: number;
  version: number;
  stops: OperatorRouteStop[];
};

function addMinutesToLocal(serviceDate: string, startTime: string, minutes: number) {
  const [hours, mins] = startTime.slice(0, 5).split(":").map(Number);
  const date = new Date(`${serviceDate}T00:00:00Z`);
  date.setUTCMinutes(hours * 60 + mins + minutes);
  const local = `${date.toISOString().slice(0, 10)}T${date.toISOString().slice(11, 16)}`;
  return localDateTimeToUtc(local, DEFAULT_TZ);
}

export async function getOperatorRoutes(from: string, to: string, operatorId?: string): Promise<OperatorRouteDay[]> {
  if (!isSupabaseConfigured()) return [];
  const s = await createServiceClient();
  let query = s.from("operator_route_days")
    .select("id,service_date,operator_id,start_time,spacing_minutes,version,profiles!operator_route_days_operator_id_fkey(full_name,email),operator_route_stops(id,machine_id,position,notes,machines(name,display_name))")
    .gte("service_date", from).lte("service_date", to).order("service_date").order("operator_id");
  if (operatorId) query = query.eq("operator_id", operatorId);
  const { data, error } = await query;
  if (error) throw error;
  const rows = (data as Record<string, unknown>[]) ?? [];
  const machineIds = [...new Set(rows.flatMap((row) => ((row.operator_route_stops as Record<string, unknown>[]) ?? []).map((stop) => String(stop.machine_id))))];
  const reportsByMachineDay = new Map<string, string>();
  if (machineIds.length) {
    const rangeFrom = localDateTimeToUtc(`${from}T00:00`, DEFAULT_TZ);
    const end = new Date(`${to}T00:00:00Z`); end.setUTCDate(end.getUTCDate() + 1);
    const rangeTo = localDateTimeToUtc(`${end.toISOString().slice(0, 10)}T00:00`, DEFAULT_TZ);
    const { data: reports, error: reportError } = await s.from("service_action_reports")
      .select("id,machine_id,occurred_at").in("machine_id", machineIds).eq("status", "confirmed")
      .gte("occurred_at", rangeFrom).lt("occurred_at", rangeTo).order("occurred_at");
    if (reportError) throw reportError;
    for (const report of reports ?? []) reportsByMachineDay.set(`${report.machine_id}:${ymd(new Date(report.occurred_at), DEFAULT_TZ)}`, report.id);
  }
  return rows.map((row) => {
    const profile = (Array.isArray(row.profiles) ? row.profiles[0] : row.profiles) as { full_name: string | null; email: string | null } | null;
    const serviceDate = String(row.service_date);
    const spacingMinutes = Number(row.spacing_minutes);
    const stops = ((row.operator_route_stops as Record<string, unknown>[]) ?? []).sort((a, b) => Number(a.position) - Number(b.position));
    return {
      id: String(row.id), serviceDate, operatorId: String(row.operator_id),
      operatorName: profile?.full_name || profile?.email || "Operator",
      startTime: String(row.start_time).slice(0, 5), spacingMinutes, version: Number(row.version),
      stops: stops.map((stop) => {
        const machine = (Array.isArray(stop.machines) ? stop.machines[0] : stop.machines) as { name: string; display_name: string | null } | null;
        const reportId = reportsByMachineDay.get(`${stop.machine_id}:${serviceDate}`) ?? null;
        return {
          id: String(stop.id), machineId: String(stop.machine_id), machineName: machine?.display_name || machine?.name || "Unknown machine",
          position: Number(stop.position), plannedAt: addMinutesToLocal(serviceDate, String(row.start_time), Number(stop.position) * spacingMinutes),
          notes: stop.notes ? String(stop.notes) : null, completed: !!reportId, reportId,
        };
      }),
    };
  });
}
