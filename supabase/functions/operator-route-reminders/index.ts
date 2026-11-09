import { createClient, type SupabaseClient } from "@supabase/supabase-js";

type PushToken = { id: string; token: string };
type ClaimedReminder = {
  delivery_id: string;
  route_stop_id: string;
  operator_id: string;
  machine_id: string;
  machine_name: string;
  reminder_at: string;
  claim_token: string;
  push_tokens: PushToken[];
};

function env(name: string) { const value = Deno.env.get(name); if (!value) throw new Error(`${name} is not configured`); return value; }

async function rpc(s: SupabaseClient, name: string, args: Record<string, unknown>) {
  const { data, error } = await s.rpc(name, args); if (error) throw error; return data;
}

async function sendReminder(s: SupabaseClient, reminder: ClaimedReminder) {
  const tokens = Array.isArray(reminder.push_tokens) ? reminder.push_tokens : [];
  if (!tokens.length) {
    await rpc(s, "complete_operator_route_reminder", { p_delivery_id: reminder.delivery_id, p_claim_token: reminder.claim_token, p_provider_ids: [], p_no_device: true });
    return;
  }
  const providerIds: string[] = [];
  let accepted = 0;
  for (let offset = 0; offset < tokens.length; offset += 100) {
    const chunk = tokens.slice(offset, offset + 100);
    const response = await fetch("https://exp.host/--/api/v2/push/send", {
      method: "POST",
      headers: { Accept: "application/json", "Content-Type": "application/json", ...(Deno.env.get("EXPO_ACCESS_TOKEN") ? { Authorization: `Bearer ${Deno.env.get("EXPO_ACCESS_TOKEN")}` } : {}) },
      body: JSON.stringify(chunk.map((token) => ({
        to: token.token, sound: "default", title: "Scheduled machine visit",
        body: `Has ${reminder.machine_name} been completed? Open the Action Report to record the visit.`,
        data: { type: "planned_visit_reminder", visitId: reminder.route_stop_id, machineId: reminder.machine_id },
        channelId: "route-reminders",
      }))),
    });
    if (!response.ok) throw new Error(`Expo ${response.status}: ${await response.text()}`);
    const tickets = (await response.json() as { data?: { id?: string; status?: string; message?: string; details?: { error?: string } }[] }).data ?? [];
    for (let index = 0; index < chunk.length; index++) {
      const ticket = tickets[index];
      if (ticket?.status === "ok") { accepted += 1; if (ticket.id) providerIds.push(ticket.id); }
      else if (ticket?.details?.error === "DeviceNotRegistered") await s.from("mobile_push_tokens").delete().eq("id", chunk[index].id);
      else throw new Error(`Expo rejected reminder: ${ticket?.message ?? "invalid response"}`);
    }
  }
  await rpc(s, "complete_operator_route_reminder", { p_delivery_id: reminder.delivery_id, p_claim_token: reminder.claim_token, p_provider_ids: providerIds, p_no_device: accepted === 0 });
}

if (import.meta.main) Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    const s = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
    const valid = await rpc(s, "verify_operator_route_reminders_token", { p_token: request.headers.get("x-cron-token") });
    if (valid !== true) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const reminders = await rpc(s, "claim_operator_route_reminders", { p_limit: 50 }) as ClaimedReminder[];
    const counts = { claimed: reminders.length, sent: 0, failed: 0 };
    for (const reminder of reminders) {
      try { await sendReminder(s, reminder); counts.sent += 1; }
      catch (error) {
        console.error("Route reminder failed", { deliveryId: reminder.delivery_id, error });
        await rpc(s, "fail_operator_route_reminder", { p_delivery_id: reminder.delivery_id, p_claim_token: reminder.claim_token, p_error: error instanceof Error ? error.message : String(error) }).catch(console.error);
        counts.failed += 1;
      }
    }
    return Response.json(counts);
  } catch (error) {
    console.error("Route reminder request failed", error);
    return Response.json({ error: "Route reminder delivery unavailable" }, { status: 500 });
  }
});
