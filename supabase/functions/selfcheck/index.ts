// Home Base Test: "selfcheck" Edge Function. Deploy with "Verify JWT" OFF (it checks the sign-in itself).
// Runs six checks and saves each result to the "checks" table. Never fires a Claude run.

import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, apikey, content-type, x-client-info",
  "access-control-allow-methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "content-type": "application/json" } });

const BASE = Deno.env.get("SUPABASE_URL")!;
function serviceKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = createClient(BASE, serviceKey(), { auth: { persistSession: false } });

async function signedInPerson(req: Request) {
  const token = (req.headers.get("authorization") ?? "").replace(/^Bearer /i, "").trim();
  if (!token) return null;
  const { data, error } = await db.auth.getUser(token);
  const email = data?.user?.email?.toLowerCase();
  if (error || !email) return null;
  const row = await db.from("allowed_users").select("person").eq("email", email).maybeSingle();
  return row.data ? (row.data.person as string) : null;
}

let rpcId = 0;
async function mcp(person: string, tool: string, args: Record<string, unknown> = {}) {
  const key = (Deno.env.get("MCP_KEY_" + person.toUpperCase()) ?? "").trim();
  const res = await fetch(BASE + "/functions/v1/mcp", {
    method: "POST",
    headers: {
      "x-api-key": key,
      "content-type": "application/json",
      "accept": "application/json, text/event-stream",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: ++rpcId, method: "tools/call", params: { name: tool, arguments: args } }),
  });
  const out = await res.json().catch(() => ({}));
  if (!res.ok || out.error) throw new Error("mcp " + tool + " failed: HTTP " + res.status + " " + (out?.error?.message ?? ""));
  if (out.result?.isError) throw new Error("mcp " + tool + " error: " + (out.result.content?.[0]?.text ?? "unknown"));
  return out.result.structuredContent ?? JSON.parse(out.result.content[0].text);
}

type Result = { name: string; passed: boolean; detail: string; ms: number };

async function timed(name: string, fn: () => Promise<{ passed: boolean; detail: string }>): Promise<Result> {
  const t0 = Date.now();
  try {
    const r = await fn();
    return { name, ...r, ms: Date.now() - t0 };
  } catch (e) {
    return { name, passed: false, detail: (e instanceof Error ? e.message : String(e)).slice(0, 500), ms: Date.now() - t0 };
  }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Use POST." }, 405);

  const person = await signedInPerson(req);
  if (!person) return json({ ok: false, error: "Sign in first (allowed addresses only)." }, 401);

  const results: Result[] = [];

  // 1. Database write then read
  results.push(await timed("1 database write then read", async () => {
    const body = "self-check database write " + crypto.randomUUID();
    const ins = await db.from("notes").insert({ author: "self-check", space: "shared", body }).select("id").single();
    if (ins.error) throw new Error("write failed: " + ins.error.message);
    const read = await db.from("notes").select("body").eq("id", ins.data.id).single();
    await db.from("notes").delete().eq("id", ins.data.id);
    if (read.error) throw new Error("read failed: " + read.error.message);
    return { passed: read.data.body === body, detail: read.data.body === body ? "wrote and read back note " + ins.data.id + " (then deleted it)" : "read back different text" };
  }));

  // 2. The mcp function answers ping
  results.push(await timed("2 connector answers ping", async () => {
    const r = await mcp(person, "ping");
    return { passed: !!r.server_time, detail: "server time " + r.server_time + ", key recognised as " + r.you_are };
  }));

  // 3. Through the connector: add 500 notes (first 100 in one timed call, the rest in calls of up to 200),
  //    then list 500 in ONE call. Pass only if 500 were added, at least 500 came back, it took under
  //    10 seconds, and every 'self-check' note was deleted afterwards.
  results.push(await timed("3 add 100 and list 500", async () => {
    const make = (start: number, n: number) =>
      Array.from({ length: n }, (_, i) => ({ author: "self-check", space: "shared", body: "self-check bulk note " + (start + i + 1) }));
    let added = 0, firstMs = 0, listMs = 0, listed = 0, totalMs = 0;
    try {
      const t0 = Date.now();
      added += (await mcp(person, "add_notes", { notes: make(0, 100) })).added;
      firstMs = Date.now() - t0;
      for (let start = 100; start < 500; start += 200) {
        added += (await mcp(person, "add_notes", { notes: make(start, Math.min(200, 500 - start)) })).added;
      }
      const t1 = Date.now();
      listed = (await mcp(person, "list_notes", { limit: 500 })).count;
      listMs = Date.now() - t1;
      totalMs = Date.now() - t0;
    } finally {
      await db.from("notes").delete().eq("author", "self-check");
    }
    const left = await db.from("notes").select("id", { count: "exact", head: true }).eq("author", "self-check");
    const leftCount = left.error ? -1 : (left.count ?? -1);
    const passed = added === 500 && listed >= 500 && totalMs < 10000 && leftCount === 0;
    return {
      passed,
      detail: "added " + added + " (first 100 in " + firstMs + " ms), listed " + listed + " in one call in " + listMs +
        " ms; total " + totalMs + " ms (limit 10000 ms); test notes left after clean-up: " + (leftCount < 0 ? "could not count" : leftCount),
    };
  }));

  // 4. export_all then import_notes; counts match
  results.push(await timed("4 export then import, counts match", async () => {
    const exp = await mcp(person, "export_all");
    const imp = await mcp(person, "import_notes", { json: JSON.stringify(exp) });
    const passed = exp.count === imp.loaded;
    return { passed, detail: "exported " + exp.count + ", loaded " + imp.loaded + " into notes_restore_test" };
  }));

  // 5. The alert email was accepted by the email service
  results.push(await timed("5 alert email accepted", async () => {
    const res = await fetch(BASE + "/functions/v1/alert", {
      method: "POST",
      headers: { "authorization": req.headers.get("authorization") ?? "", "content-type": "application/json" },
      body: "{}",
    });
    const out = await res.json().catch(() => ({}));
    return { passed: !!out.ok, detail: out.ok ? "accepted by Resend, sent to the signed-in user, " + out.to_person : String(out.error ?? ("HTTP " + res.status)) };
  }));

  // 6. Fire URL and token are present as secrets (does NOT fire a run)
  results.push(await timed("6 run-now secrets present", async () => {
    const parts: string[] = [];
    let all = true;
    for (const p of ["hussain", "zainab"]) {
      const url = (Deno.env.get("ROUTINE_URL_" + p.toUpperCase()) ?? "").trim();
      const tok = (Deno.env.get("ROUTINE_TOKEN_" + p.toUpperCase()) ?? "").trim();
      const urlOk = url.startsWith("https://api.anthropic.com/v1/claude_code/routines/") && url.endsWith("/fire");
      const ok = urlOk && tok.length > 20;
      all = all && ok;
      parts.push(p + ": " + (ok ? "URL and token present" : (urlOk ? "URL ok" : "URL missing or wrong") + ", " + (tok.length > 20 ? "token present" : "token missing")));
    }
    return { passed: all, detail: parts.join("; ") + " (no run was fired)" };
  }));

  // Never save an email address in a check result, even inside an error message.
  for (const r of results) r.detail = r.detail.replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[address removed]");

  const ran_at = new Date().toISOString();
  await db.from("checks").insert(results.map((r) => ({ ran_at, name: r.name, passed: r.passed, detail: r.detail, ms: r.ms })));
  return json({ ok: results.every((r) => r.passed), ran_at, results });
});
