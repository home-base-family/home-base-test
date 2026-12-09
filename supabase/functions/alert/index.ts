// Home Base Test: "alert" Edge Function. Deploy with "Verify JWT" OFF (it checks the sign-in itself).
// Sends a one-line email to the signed-in person's own address through Resend.
// Secrets: RESEND_API_KEY (required), ALERT_FROM (optional, default onboarding@resend.dev).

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
  const row = await db.from("allowed_users").select("person, email").eq("email", email).maybeSingle();
  return row.data ? { person: row.data.person as string, email } : null;
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);

  const me = await signedInPerson(req);
  if (!me) return json({ ok: false, error: "Sign in first (allowed addresses only)." }, 401);

  const apiKey = (Deno.env.get("RESEND_API_KEY") ?? "").trim();
  if (!apiKey) return json({ ok: false, error: "Alerts not set up yet: RESEND_API_KEY is missing." }, 503);

  const name = me.person === "zainab" ? "Zainab" : "Hussain";
  const from = Deno.env.get("ALERT_FROM") ?? "Home Base Test <onboarding@resend.dev>";
  const line = "Home Base Test alert for " + name + " at " + new Date().toISOString() + ". This is a test.";

  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "authorization": "Bearer " + apiKey, "content-type": "application/json" },
    body: JSON.stringify({ from, to: [me.email], subject: "Home Base Test alert", text: line }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = String(out?.message ?? out?.error ?? ("HTTP " + res.status)).slice(0, 300)
      .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[address removed]");
    return json({ ok: false, error: "Email service refused: " + msg }, 502);
  }
  // Reply with the person's name only: no address and no message id.
  return json({ ok: true, to_person: name, sent_at: new Date().toISOString() });
});
