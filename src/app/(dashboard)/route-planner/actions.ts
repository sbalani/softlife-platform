"use server";

import { revalidatePath } from "next/cache";
import { getSessionProfile } from "@/lib/auth/session";
import { createServiceClient } from "@/lib/supabase/server";
import { DEFAULT_TZ, localDateTimeToUtc } from "@/lib/dates";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export type RoutePlannerResult = { ok: boolean; error?: string };

export async function saveRouteScheduleDay(_previous: RoutePlannerResult | null, formData: FormData): Promise<RoutePlannerResult> {
  const actor = await getSessionProfile();
  if (!actor || actor.role !== "admin") return { ok: false, error: "Admin access required." };
  const serviceDate = String(formData.get("service_date") ?? "");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(serviceDate)) return { ok: false, error: "Choose a valid route date." };
  let routes: unknown;
  try { routes = JSON.parse(String(formData.get("routes") ?? "[]")); }
  catch { return { ok: false, error: "The route schedule is invalid." }; }
  if (!Array.isArray(routes) || routes.length > 100) return { ok: false, error: "The route schedule is invalid." };
  for (const route of routes) {
    const value = route && typeof route === "object" ? route as Record<string, unknown> : {};
    const stops = Array.isArray(value.stops) ? value.stops as Record<string, unknown>[] : [];
    if (!UUID.test(String(value.operator_id)) || !/^\d{2}:\d{2}$/.test(String(value.start_time))
      || !Number.isInteger(value.spacing_minutes) || Number(value.spacing_minutes) < 15 || Number(value.spacing_minutes) > 240
      || stops.length > 50 || stops.some((stop) => !UUID.test(String(stop.machine_id)))) return { ok: false, error: "The route schedule contains invalid values." };
    const [hour, minute] = String(value.start_time).split(":").map(Number);
    const spacing = Number(value.spacing_minutes);
    const lastVisitMinute = hour * 60 + minute + Math.max(0, stops.length - 1) * spacing;
    if (lastVisitMinute > 20 * 60) return { ok: false, error: "Shorten the visit gap so every route stop starts by 20:00." };
    try {
      for (let index = 0; index < stops.length; index++) {
        const plannedMinute = hour * 60 + minute + index * spacing;
        const plannedTime = `${String(Math.floor(plannedMinute / 60)).padStart(2, "0")}:${String(plannedMinute % 60).padStart(2, "0")}`;
        localDateTimeToUtc(`${serviceDate}T${plannedTime}`, DEFAULT_TZ);
      }
    } catch { return { ok: false, error: "A planned visit falls in a daylight-saving time that does not exist in Europe/Madrid." }; }
  }
  const { error } = await (await createServiceClient()).rpc("replace_operator_route_schedule_day", {
    p_actor_id: actor.id, p_service_date: serviceDate, p_routes: routes,
  });
  if (error) return { ok: false, error: error.message };
  revalidatePath("/route-planner");
  return { ok: true };
}
