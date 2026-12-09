// Home Base Test: "fire" Edge Function. Deploy with "Verify JWT" OFF (it checks the sign-in itself).
// Starts the signed-in person's own Claude cloud scheduled task (routine) through its API trigger.
// Secrets, one pair per person:
//   ROUTINE_URL_HUSSAIN, ROUTINE_TOKEN_HUSSAIN, ROUTINE_URL_ZAINAB, ROUTINE_TOKEN_ZAINAB
// Refuses a second press by the same person within 60 seconds.

import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

function serviceKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), { auth: { persistSession: false } });

async function signedInPerson(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "").trim();
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) return null;
  const row = await db.from("allowed_users").select("person").eq("email", email).maybeSingle();
  return row.data ? (row.data.person as string) : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);

  const person = await signedInPerson(req);
  if (!person) return json({ ok: false, error: "Sign in first (allowed addresses only)." }, 401);
  const name = person === "zainab" ? "Zainab" : "Hussain";

  const url = (Deno.env.get("ROUTINE_URL_" + person.toUpperCase()) ?? "").trim();
  const token = (Deno.env.get("ROUTINE_TOKEN_" + person.toUpperCase()) ?? "").trim();
  if (!url || !token) {
    return json({ ok: false, error: "Run Claude now is not set up yet for " + name + " (routine URL or token missing)." }, 503);
  }
  if (!url.startsWith("https://api.anthropic.com/")) {
    return json({ ok: false, error: "The routine URL secret must start with https://api.anthropic.com/." }, 500);
  }

  // 60-second lock per person
  const since = new Date(Date.now() - 60_000).toISOString();
  const recent = await db.from("fire_log").select("fired_at").eq("person", person)
    .gte("fired_at", since).order("fired_at", { ascending: false }).limit(1);
  if (recent.data && recent.data.length) {
    const wait = Math.ceil((new Date(recent.data[0].fired_at).getTime() + 60_000 - Date.now()) / 1000);
    return json({ ok: false, locked: true, error: "Already requested less than a minute ago. Try again in " + Math.max(wait, 1) + " seconds." }, 429);
  }

  const log = await db.from("fire_log").insert({ person }).select("id, fired_at").single();
  if (log.error) return json({ ok: false, error: "Could not record the press: " + log.error.message }, 500);

  let typed = "";
  try {
    const body = await req.json();
    typed = typeof body?.text === "string" ? body.text.trim().slice(0, 2000) : "";
  } catch { /* no body */ }
  const text = "Run requested by " + name + " at " + log.data.fired_at + " (UTC) from the Home Base Test page." +
    (typed ? " Text typed on the page: " + typed : " No text was typed.");

  let ok = false, detail = "", sessionUrl: string | null = null;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: {
        "authorization": "Bearer " + token,
        "anthropic-version": "2023-06-01",
        "anthropic-beta": "experimental-cc-routine-2026-04-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({ text }),
    });
    const out = await res.json().catch(() => ({}));
    if (res.ok) {
      ok = true;
      sessionUrl = out?.claude_code_session_url ?? null;
      detail = "Claude accepted the request.";
    } else {
      detail = "Claude refused (HTTP " + res.status + "): " +
        String(out?.error?.message ?? out?.message ?? "no message").slice(0, 300);
    }
  } catch (e) {
    detail = "Could not reach Claude: " + (e instanceof Error ? e.message : String(e)).slice(0, 300);
  }

  await db.from("fire_log").update({ ok, detail, session_url: sessionUrl }).eq("id", log.data.id);
  if (ok) {
    await db.from("notes").insert({ author: name, space: "shared", body: "Run requested by " + name });
    return json({ ok: true, fired_at: log.data.fired_at, session_url: sessionUrl });
  }
  return json({ ok: false, fired_at: log.data.fired_at, error: detail }, 502);
});
