// Home Base Test: remote MCP server (Streamable HTTP, stateless, plain JSON replies).
// Supabase Edge Function "mcp". Deploy with "Verify JWT" OFF: this function checks its own key.
//
// Secrets (Supabase > Edge Functions > Secrets):
//   MCP_KEY_HUSSAIN, MCP_KEY_ZAINAB  long random keys, one per person
// Claude sends the key in the request header  x-api-key: <key>
// (Authorization: Bearer <key> also works.)

import { createClient } from "npm:@supabase/supabase-js@2.49.4";

const SERVER = { name: "home-base-test", version: "1.0.0" };
const SUPPORTED_VERSIONS = ["2026-07-28", "2025-11-25", "2025-06-18", "2025-03-26"];
const SPACES = ["zainab", "hussain", "shared"] as const;
const PEOPLE = {
  hussain: { name: "Hussain", space: "hussain" },
  zainab: { name: "Zainab", space: "zainab" },
} as const;
type Person = keyof typeof PEOPLE;

function serviceKey(): string {
  try {
    const keys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
    if (keys.default) return keys.default;
  } catch { /* fall through */ }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}
const db = createClient(Deno.env.get("SUPABASE_URL")!, serviceKey(), {
  auth: { persistSession: false },
});

// ---------- auth ----------
function safeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a), eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}
function whoIs(req: Request): Person | null {
  const auth = (req.headers.get("authorization") ?? "").trim();
  const key = (req.headers.get("x-api-key") ??
    (auth.toLowerCase().startsWith("bearer ") ? auth.slice(7) : "")).trim();
  const lens: number[] = [];
  if (key.length >= 20) {
    for (const p of Object.keys(PEOPLE) as Person[]) {
      const expected = (Deno.env.get("MCP_KEY_" + p.toUpperCase()) ?? "").trim();
      lens.push(expected.length);
      if (expected.length >= 20 && safeEqual(key, expected)) return p;
    }
  }
  // Safe diagnostics: lengths only, never key values.
  console.log("auth refused: x-api-key=" + req.headers.has("x-api-key") +
    " authorization=" + (!auth ? "none" : auth.includes(" ") ? auth.split(" ")[0].slice(0, 12) : "no-scheme") +
    " key_len=" + key.length + " expected_lens=" + lens.join(",") +
    " key_kind=" + (key.toLowerCase() === "x-api-key" ? "the-words-x-api-key"
      : /^[*\u2022\u25CF.]+$/.test(key) ? "masked-dots"
      : /^[A-Za-z0-9]+$/.test(key) ? "letters-and-digits"
      : /\s/.test(key) ? "has-spaces" : "other-characters"));
  return null;
}
function originAllowed(req: Request): boolean {
  const o = req.headers.get("origin");
  if (!o) return true; // server-to-server calls (Claude's cloud) send no Origin
  try {
    const h = new URL(o).hostname;
    return ["claude.ai", "claude.com", "anthropic.com"].some((d) => h === d || h.endsWith("." + d));
  } catch { return false; }
}

// ---------- tools ----------
const TOOLS = [
  {
    name: "ping",
    description: "Check the connection. Returns the server time.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "list_notes",
    description: "List notes, newest first. space is optional (zainab, hussain or shared); leave it out for all spaces. limit defaults to 50, maximum 1000.",
    inputSchema: {
      type: "object",
      properties: {
        space: { type: "string", enum: [...SPACES] },
        limit: { type: "integer", minimum: 1, maximum: 1000 },
      },
      additionalProperties: false,
    },
  },
  {
    name: "add_note",
    description: "Add one note. author defaults to the key owner's name; space defaults to the key owner's own space.",
    inputSchema: {
      type: "object",
      properties: {
        author: { type: "string", maxLength: 100 },
        body: { type: "string", minLength: 1, maxLength: 5000 },
        space: { type: "string", enum: [...SPACES] },
      },
      required: ["body"],
      additionalProperties: false,
    },
  },
  {
    name: "add_notes",
    description: "Add up to 200 notes in one call. Each note has body, and optional author and space (same defaults as add_note).",
    inputSchema: {
      type: "object",
      properties: {
        notes: {
          type: "array",
          minItems: 1,
          maxItems: 200,
          items: {
            type: "object",
            properties: {
              author: { type: "string", maxLength: 100 },
              body: { type: "string", minLength: 1, maxLength: 5000 },
              space: { type: "string", enum: [...SPACES] },
            },
            required: ["body"],
            additionalProperties: false,
          },
        },
      },
      required: ["notes"],
      additionalProperties: false,
    },
  },
  {
    name: "export_all",
    description: "Return every note as one JSON document: { exported_at, count, notes: [...] }.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
  {
    name: "import_notes",
    description: "Load an export (the JSON document from export_all, as text or object) into the notes_restore_test table after emptying it. Returns the count loaded. Never touches the real notes table.",
    inputSchema: {
      type: "object",
      properties: { json: { type: ["string", "object"] } },
      required: ["json"],
      additionalProperties: false,
    },
  },
  {
    name: "get_checks",
    description: "Return the latest result of every self-check.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
  },
];

class ToolError extends Error {}

function cleanNote(n: Record<string, unknown>, who: Person) {
  const body = typeof n.body === "string" ? n.body.trim() : "";
  if (!body) throw new ToolError("Each note needs a non-empty body.");
  if (body.length > 5000) throw new ToolError("A note body can be at most 5000 characters.");
  const author = typeof n.author === "string" && n.author.trim()
    ? n.author.trim().slice(0, 100)
    : PEOPLE[who].name;
  const space = n.space ?? PEOPLE[who].space;
  if (!SPACES.includes(space as typeof SPACES[number])) {
    throw new ToolError("space must be zainab, hussain or shared.");
  }
  return { author, body, space: space as string };
}

async function exportAll() {
  const notes: unknown[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db.from("notes")
      .select("id, created_at, author, body, space")
      .order("id", { ascending: true }).range(from, from + 999);
    if (error) throw new ToolError(error.message);
    notes.push(...data);
    if (data.length < 1000) break;
  }
  return { exported_at: new Date().toISOString(), count: notes.length, notes };
}

async function callTool(name: string, args: Record<string, unknown>, who: Person) {
  switch (name) {
    case "ping":
      return { server_time: new Date().toISOString(), you_are: PEOPLE[who].name };

    case "list_notes": {
      const limit = Math.min(Math.max(Number(args.limit ?? 50) || 50, 1), 1000);
      let q = db.from("notes").select("id, created_at, author, body, space")
        .order("created_at", { ascending: false }).limit(limit);
      if (args.space) {
        if (!SPACES.includes(args.space as typeof SPACES[number])) {
          throw new ToolError("space must be zainab, hussain or shared.");
        }
        q = q.eq("space", args.space as string);
      }
      const { data, error } = await q;
      if (error) throw new ToolError(error.message);
      return { count: data.length, notes: data };
    }

    case "add_note": {
      const row = cleanNote(args, who);
      const { data, error } = await db.from("notes").insert(row)
        .select("id, created_at, author, body, space").single();
      if (error) throw new ToolError(error.message);
      return { added: data };
    }

    case "add_notes": {
      const list = args.notes;
      if (!Array.isArray(list) || list.length < 1) throw new ToolError("notes must be a non-empty list.");
      if (list.length > 200) throw new ToolError("At most 200 notes per call.");
      const rows = list.map((n) => cleanNote(n as Record<string, unknown>, who));
      const { data, error } = await db.from("notes").insert(rows).select("id");
      if (error) throw new ToolError(error.message);
      return { added: data.length, first_id: data[0]?.id, last_id: data[data.length - 1]?.id };
    }

    case "export_all":
      return await exportAll();

    case "import_notes": {
      let doc = args.json as unknown;
      if (typeof doc === "string") {
        try { doc = JSON.parse(doc); } catch { throw new ToolError("json is not valid JSON."); }
      }
      const notes = Array.isArray(doc) ? doc : (doc as { notes?: unknown[] })?.notes;
      if (!Array.isArray(notes)) throw new ToolError("Expected an export with a notes list.");
      const rows = notes.map((n) => {
        const r = n as Record<string, unknown>;
        if (r.id == null || !r.created_at || !r.author || !r.body || !r.space) {
          throw new ToolError("Every note in the export needs id, created_at, author, body and space.");
        }
        return { id: r.id, created_at: r.created_at, author: r.author, body: r.body, space: r.space };
      });
      const del = await db.from("notes_restore_test").delete().gte("id", -9e15);
      if (del.error) throw new ToolError(del.error.message);
      for (let i = 0; i < rows.length; i += 500) {
        const { error } = await db.from("notes_restore_test").insert(rows.slice(i, i + 500));
        if (error) throw new ToolError(error.message);
      }
      const { count, error } = await db.from("notes_restore_test")
        .select("id", { count: "exact", head: true });
      if (error) throw new ToolError(error.message);
      return { loaded: count, in_export: rows.length };
    }

    case "get_checks": {
      const { data, error } = await db.from("checks")
        .select("ran_at, name, passed, detail, ms")
        .order("ran_at", { ascending: false }).limit(300);
      if (error) throw new ToolError(error.message);
      const latest: Record<string, unknown> = {};
      for (const c of data) if (!(c.name in latest)) latest[c.name] = c;
      return { checks: Object.values(latest) };
    }

    default:
      throw new ToolError("Unknown tool: " + name);
  }
}

// ---------- JSON-RPC ----------
type Rpc = { jsonrpc?: string; id?: string | number | null; method?: string; params?: Record<string, unknown> };
const ok = (id: Rpc["id"], result: unknown) => ({ jsonrpc: "2.0", id, result });
const fail = (id: Rpc["id"], code: number, message: string) => ({ jsonrpc: "2.0", id: id ?? null, error: { code, message } });

async function handle(msg: Rpc, who: Person) {
  const id = msg.id;
  const isNotification = id === undefined;
  switch (msg.method) {
    case "initialize": {
      const asked = String(msg.params?.protocolVersion ?? "");
      return ok(id, {
        protocolVersion: SUPPORTED_VERSIONS.includes(asked) ? asked : SUPPORTED_VERSIONS[0],
        capabilities: { tools: { listChanged: false } },
        serverInfo: SERVER,
        instructions: "Home Base Test: a throwaway test notebook for Zainab and Hussain. Spaces: zainab, hussain, shared. Never store real personal data, email content, account numbers or passwords.",
      });
    }
    case "ping":
      return ok(id, {});
    case "tools/list":
      return ok(id, { tools: TOOLS });
    case "tools/call": {
      const name = String(msg.params?.name ?? "");
      const args = (msg.params?.arguments ?? {}) as Record<string, unknown>;
      try {
        const result = await callTool(name, args, who);
        return ok(id, {
          content: [{ type: "text", text: JSON.stringify(result) }],
          structuredContent: result,
          isError: false,
        });
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        return ok(id, { content: [{ type: "text", text: "Error: " + message }], isError: true });
      }
    }
    default:
      if (isNotification) return null; // notifications/initialized etc.
      return fail(id, -32601, "Method not found: " + msg.method);
  }
}

const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...extra },
  });

Deno.serve(async (req) => {
  if (!originAllowed(req)) return json({ error: "Origin not allowed" }, 403);
  if (req.method !== "POST") {
    return json({ error: "Use POST. This MCP server is stateless." }, 405, { allow: "POST" });
  }
  const who = whoIs(req);
  if (!who) return json(fail(null, -32001, "Missing or wrong key."), 401);

  let payload: Rpc | Rpc[];
  try { payload = await req.json(); } catch { return json(fail(null, -32700, "Parse error"), 400); }

  if (Array.isArray(payload)) {
    const out = (await Promise.all(payload.map((m) => handle(m, who)))).filter(Boolean);
    return out.length ? json(out) : new Response(null, { status: 202 });
  }
  const out = await handle(payload, who);
  return out ? json(out) : new Response(null, { status: 202 });
});
