import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionProfile } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/server";
import { DEFAULT_TZ, ymd } from "@/lib/dates";
import { getOperatorRoutes } from "@/lib/data/operator-routes";
import { RoutePlannerBoard } from "./RoutePlannerBoard";

export const dynamic = "force-dynamic";

function shiftDay(day: string, amount: number) { const date = new Date(`${day}T00:00:00Z`); date.setUTCDate(date.getUTCDate() + amount); return date.toISOString().slice(0, 10); }

export default async function RoutePlannerPage({ searchParams }: { searchParams: Promise<{ date?: string }> }) {
  const session = await getSessionProfile();
  if (!session || session.role !== "admin") redirect("/refills");
  const requested = (await searchParams).date;
  const today = ymd(new Date(), DEFAULT_TZ);
  const serviceDate = requested && /^\d{4}-\d{2}-\d{2}$/.test(requested) ? requested : today;
  const s = await createServiceClient();
  const [{ data: profiles, error: profileError }, { data: machineRows, error: machineError }, routes] = await Promise.all([
    s.from("profiles").select("id,full_name,email").eq("role", "operator").order("full_name"),
    s.from("machines").select("id,name,display_name").eq("deployed", true).order("name"),
    getOperatorRoutes(serviceDate, serviceDate),
  ]);
  if (profileError) throw profileError;
  if (machineError) throw machineError;
  const operators = (profiles ?? []).map((profile) => ({ id: profile.id, name: profile.full_name || profile.email || "Operator" }));
  const machines = (machineRows ?? []).map((machine) => ({ id: machine.id, name: machine.display_name || machine.name }));
  return <div className="space-y-6"><header className="flex flex-wrap items-end justify-between gap-4"><div><h1 className="font-display text-3xl font-bold text-cocoa">Route planner</h1><p className="mt-1 text-sm text-taupe">Assign and order operator visits. Published routes grant machine access on the planned day.</p></div><div className="flex items-center gap-2"><Link href={`/route-planner?date=${shiftDay(serviceDate, -1)}`} className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-bold text-cocoa">Previous</Link><form><input type="date" name="date" defaultValue={serviceDate} className="rounded-lg border border-line bg-white px-3 py-2 text-sm text-cocoa" /><button className="ml-2 rounded-lg border border-line bg-white px-3 py-2 text-sm font-bold text-cocoa">Open</button></form><Link href={`/route-planner?date=${shiftDay(serviceDate, 1)}`} className="rounded-lg border border-line bg-white px-3 py-2 text-sm font-bold text-cocoa">Next</Link></div></header><div className="rounded-xl bg-sand/40 px-4 py-3 text-sm font-bold text-cocoa">Planning {new Date(`${serviceDate}T12:00:00Z`).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "UTC" })}</div><RoutePlannerBoard serviceDate={serviceDate} operators={operators} machines={machines} initialRoutes={operators.map((operator) => { const route = routes.find((item) => item.operatorId === operator.id); return { operatorId: operator.id, startTime: route?.startTime ?? "10:00", spacingMinutes: route?.spacingMinutes ?? 120, machineIds: route?.stops.map((stop) => stop.machineId) ?? [] }; })} /></div>;
}
