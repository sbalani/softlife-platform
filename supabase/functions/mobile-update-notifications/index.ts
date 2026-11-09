import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const APP_ID = "6798337725";
const APP_URL = `https://apps.apple.com/es/app/softlife-haccp/id${APP_ID}`;

function env(name: string) { const value = Deno.env.get(name); if (!value) throw new Error(`${name} is not configured`); return value; }
async function rpc(s: SupabaseClient, name: string, args: Record<string, unknown>) { const { data, error } = await s.rpc(name, args); if (error) throw error; return data; }

if (import.meta.main) Deno.serve(async (request) => {
  if (request.method !== "POST") return new Response("Method not allowed", { status: 405 });
  try {
    const s = createClient(env("SUPABASE_URL"), env("SUPABASE_SERVICE_ROLE_KEY"), { auth: { persistSession: false, autoRefreshToken: false } });
    const valid = await rpc(s, "verify_mobile_update_notifications_token", { p_token: request.headers.get("x-cron-token") });
    if (valid !== true) return Response.json({ error: "Unauthorized" }, { status: 401 });
    const lookup = await fetch(`https://itunes.apple.com/lookup?id=${APP_ID}&country=es`);
    if (!lookup.ok) throw new Error(`App Store lookup failed with HTTP ${lookup.status}`);
    const body = await lookup.json() as { results?: { version?: string; releaseNotes?: string; trackViewUrl?: string; currentVersionReleaseDate?: string }[] };
    const release = body.results?.[0];
    if (!release?.version || !/^\d+(\.\d+){1,3}$/.test(release.version)) throw new Error("App Store returned an invalid version");
    const { data: existing, error: existingError } = await s.from("mobile_ios_releases").select("version,notified_at").eq("version", release.version).maybeSingle();
    if (existingError) throw existingError;
    if (existing?.notified_at) return Response.json({ version: release.version, duplicate: true, pushes: 0 });
    if (!existing) {
      const { error } = await s.from("mobile_ios_releases").insert({ version: release.version, release_notes: release.releaseNotes ?? null,
        app_store_url: release.trackViewUrl ?? APP_URL, published_at: release.currentVersionReleaseDate ?? new Date().toISOString() });
      if (error && error.code !== "23505") throw error;
    }
    const { data: tokenRows, error: tokenError } = await s.from("mobile_push_tokens").select("id,expo_push_token").eq("platform", "ios");
    if (tokenError) throw tokenError;
    const tokens = tokenRows ?? [];
    let accepted = 0;
    for (let offset = 0; offset < tokens.length; offset += 100) {
      const chunk = tokens.slice(offset, offset + 100);
      const response = await fetch("https://exp.host/--/api/v2/push/send", { method: "POST", headers: { Accept: "application/json", "Content-Type": "application/json", ...(Deno.env.get("EXPO_ACCESS_TOKEN") ? { Authorization: `Bearer ${Deno.env.get("EXPO_ACCESS_TOKEN")}` } : {}) }, body: JSON.stringify(chunk.map((token) => ({ to: token.expo_push_token, sound: "default", title: "SoftLife app update available", body: `Version ${release.version} is available on the App Store.`, data: { type: "mobile_app_update", platform: "ios", releaseId: `ios-${release.version}` }, channelId: "app-updates" }))) });
      if (!response.ok) throw new Error(`Expo ${response.status}: ${await response.text()}`);
      const tickets = (await response.json() as { data?: { status?: string; details?: { error?: string } }[] }).data ?? [];
      for (let index = 0; index < chunk.length; index++) {
        if (tickets[index]?.status === "ok") accepted += 1;
        else if (tickets[index]?.details?.error === "DeviceNotRegistered") await s.from("mobile_push_tokens").delete().eq("id", chunk[index].id);
      }
    }
    const { error: updateError } = await s.from("mobile_ios_releases").update({ notified_at: new Date().toISOString(), notification_error: null }).eq("version", release.version);
    if (updateError) throw updateError;
    return Response.json({ version: release.version, duplicate: false, pushes: accepted });
  } catch (error) {
    console.error("Mobile update notification request failed", error);
    return Response.json({ error: "Mobile update notification delivery unavailable" }, { status: 500 });
  }
});
