# Home Base Test: state

Read this first in any new session. Updated at the end of every stage.

## What exists
- Supabase organization "Home Base Family" (Free plan), owned by Hussain's Supabase login "hussaink-lab". Zainab not invited yet.
- Supabase project `home-base-test`, ref `acwxccmuiorqsxhhftex`, region Americas (West US / Oregon).
- Database (layer 1), from `supabase/migrations/001_init.sql`, run in the SQL editor:
  - tables `notes`, `notes_restore_test`, `checks`, `fire_log`, `allowed_users`
  - RLS on every table; only allow-listed signed-in users can read/write; `anon` has no access
  - realtime on `notes`, `checks`, `fire_log`
  - Auth hook "Before User Created" -> `public.hook_before_user_created` (enabled)
- Edge Function `mcp` (layer 2), deployed from the dashboard editor, "Verify JWT" OFF.
  URL: https://acwxccmuiorqsxhhftex.supabase.co/functions/v1/mcp
- Edge Functions `alert`, `fire`, `selfcheck` (layer 3), deployed from the dashboard editor, "Verify JWT" OFF; each checks the sign-in and the allow-list itself. Editor text matches the repo files (SHA-256 checked).
- Edge Function secrets: `MCP_KEY_HUSSAIN`, `MCP_KEY_ZAINAB` (20 characters each), `RESEND_API_KEY`; all kept in 1Password.
- Allow-list rows (in the database only): hussain and zainab, one Gmail address each.
- Resend account (free, Hussain's). No verified domain, so alerts can only go to Hussain's own Gmail.
- `index.html`: the page (not yet hosted). Uses the project URL and the publishable key, both public by design.
- Hussain's claude.ai custom connector "Home Base Test" with header `x-api-key`.

## What works (checked)
- Layer 1: tables, RLS, realtime and anon lock verified by query (2026-12-09).
- Layer 2: no key -> 401, GET -> 405, foreign Origin -> 403.
- Layer 3: `alert`, `fire`, `selfcheck` refuse calls without a sign-in (401).
- Sign-in lock: a stranger address gets 403 "This address is not allowed to sign in to Home Base Test."
- T1 (partial, Hussain): claude.ai chat called ping and add_note; note #1 "Hussain connected" in space hussain, verified in the database.

## What is next
1. GitHub organization (both owners), public repo, GitHub Pages.
2. Supabase Auth Site URL / redirect URLs = the Pages address.
3. Routines (cloud scheduled tasks) for each person + API trigger tokens into secrets.
4. Test the page signed in (notes, backup, alert, checks).
5. README, then run all checks.
6. Zainab: alerts to her address need a verified domain in Resend (not set up).

## Known problems / lessons
- Pasting the key into Claude's "Request headers" value box failed (Claude sent 9 characters). Typing the key by hand worked. Tell Zainab to type hers.
- Claude in Chrome cannot open claude.ai Settings pages; the person must do connector steps.
- The `mcp` function logs refused attempts with lengths and a "key_kind" only, never key values.
- Pasting into Resend/Supabase fields works; only Claude's connector box failed.
- Code is pasted into the Supabase dashboard editor (no CLI on this Mac). After pasting, compare the SHA-256 of the editor text with the local file.
