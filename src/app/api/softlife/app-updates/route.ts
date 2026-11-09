import { getApiSession } from "@/lib/auth/api-session";
import { createServiceClient } from "@/lib/supabase/server";
import { compareMobileVersions, MOBILE_APK_BUCKET, type MobileApkBuild } from "@/lib/mobile-builds";

export const runtime = "nodejs";

const IOS_APP_ID = "6798337725";
const IOS_URL = `https://apps.apple.com/es/app/softlife-haccp/id${IOS_APP_ID}`;

export async function GET(request: Request) {
  const session = await getApiSession(request);
  if (!session) return Response.json({ error: { message: "Unauthorized" } }, { status: 401 });
  const params = new URL(request.url).searchParams;
  const platform = params.get("platform");
  const installedVersion = params.get("installed_version")?.trim() ?? "0";
  const installedBuild = params.get("installed_build")?.trim() ?? null;
  if (!/^[0-9A-Za-z.+-]{1,64}$/.test(installedVersion) || !["android", "ios"].includes(platform ?? "")) {
    return Response.json({ error: { message: "Invalid update request." } }, { status: 400 });
  }
  if (platform === "ios") {
    const response = await fetch(`https://itunes.apple.com/lookup?id=${IOS_APP_ID}&country=es`, { next: { revalidate: 3600 } });
    if (!response.ok) return Response.json({ error: { message: "App Store version is unavailable." } }, { status: 502 });
    const body = await response.json() as { results?: { version?: string; releaseNotes?: string; trackViewUrl?: string }[] };
    const release = body.results?.[0];
    if (!release?.version) return Response.json({ update_available: false, platform, installed_version: installedVersion });
    return Response.json({ update_available: compareMobileVersions(release.version, installedVersion) > 0, platform,
      installed_version: installedVersion, latest_version: release.version, release_notes: release.releaseNotes ?? null,
      install_url: release.trackViewUrl ?? IOS_URL, release_id: `ios-${release.version}` }, { headers: { "cache-control": "private, no-store" } });
  }
  const s = await createServiceClient();
  const { data, error } = await s.from("mobile_apk_builds").select("id,version,build_number,release_notes,object_path,byte_size,sha256,published_at")
    .order("published_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (error) return Response.json({ error: { message: error.message } }, { status: 500 });
  if (!data) return Response.json({ update_available: false, platform, installed_version: installedVersion });
  const build = data as MobileApkBuild;
  const { data: signed, error: signedError } = await s.storage.from(MOBILE_APK_BUCKET).createSignedUrl(build.object_path, 900, { download: `softlife-${build.version ?? build.id}.apk` });
  if (signedError) return Response.json({ error: { message: signedError.message } }, { status: 500 });
  const versionComparison = build.version ? compareMobileVersions(build.version, installedVersion) : 0;
  const newerBuild = versionComparison === 0 && /^\d+$/.test(build.build_number ?? "") && /^\d+$/.test(installedBuild ?? "")
    && Number(build.build_number) > Number(installedBuild);
  const latestBuild = /^\d+$/.test(build.build_number ?? "") ? Number(build.build_number) : null;
  const currentBuild = /^\d+$/.test(installedBuild ?? "") ? Number(installedBuild) : null;
  const updateAvailable = build.version ? versionComparison > 0 || newerBuild
    : latestBuild === null || currentBuild === null || latestBuild > currentBuild;
  return Response.json({ update_available: updateAvailable, platform,
    installed_version: installedVersion, latest_version: build.version, build_number: latestBuild,
    latest_build: latestBuild, installed_build: currentBuild,
    release_notes: build.release_notes, install_url: signed.signedUrl, release_id: build.id, sha256: build.sha256,
    byte_size: build.byte_size }, { headers: { "cache-control": "private, no-store" } });
}
