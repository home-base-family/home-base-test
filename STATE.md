# Home Base Test: state

Read this first in any new session. Updated at the end of every stage.

## What exists
- Supabase organization "Home Base Family" (Free plan), owned by Hussain's Supabase login "hussaink-lab". Zainab is an Owner (accepted 2026-12-09).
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
- Allow-list rows: hussain and zainab, one Gmail address each. The two addresses exist in `allowed_users` and in Supabase's own sign-in records (`auth.users`); neither can be read by the page or the connector. Until 2026-12-09 they also appeared in check-5 results; those rows were deleted and the code fixed (see below).
- Resend account (free, Hussain's). Domain hussainkamani.com verified 2026-12-09 (Bluehost DNS: CNAME send, CNAME rsend, TXT resend._domainkey; DMARC not added). Secret ALERT_FROM = Home Base Test <alerts@hussainkamani.com>.
- GitHub organization `home-base-family` (owner: hussaink-lab; Zainab (zsozzer-max) is an Owner, accepted 2026-12-09), public repo `home-base-test`, files uploaded through the web (no git push; local history stays private).
- The page, live on GitHub Pages: https://home-base-family.github.io/home-base-test/ (Supabase Site URL and redirect URL set to it).
- `index.html`: the page. Uses the project URL and the publishable key, both public by design.
- Hussain's claude.ai custom connector "Home Base Test" with header `x-api-key`.

## What works (checked)
- Layer 1: tables, RLS, realtime and anon lock verified by query (2026-12-09).
- Layer 2: no key -> 401, GET -> 405, foreign Origin -> 403.
- Layer 3: `alert`, `fire`, `selfcheck` refuse calls without a sign-in (401).
- Sign-in lock: a stranger address gets 403 "This address is not allowed to sign in to Home Base Test."
- Page, signed in as Hussain (2026-12-09): add note, tabs, Run all checks. Checks 1-5 pass (100 added + 500 listed in 809 ms; alert accepted by Resend). Check 6 fails until the routine URLs and tokens are set.
- Run Claude now (Hussain, 2026-12-09): cloud scheduled task "Home Base Test run" (daily 14:36 + API trigger; only Gmail and Home Base Test connectors; no repository). Secrets ROUTINE_URL_HUSSAIN / ROUTINE_TOKEN_HUSSAIN set. T3 passed: press -> note by 'Claude routine' repeating the text ~6 s later, page showed done. T10 passed: 'EMAIL test' -> note 'newest email read' with no email content. 60-second lock passed (second press refused, no second run).
- T1 (partial, Hussain): claude.ai chat called ping and add_note; note #1 "Hussain connected" in space hussain, verified in the database.

## What is next
1. Zainab's half done 2026-12-09: connector (note 'Zainab connected'), her scheduled task + secrets, page sign-in, Run Claude now with EMAIL (notes 315/316), test alert reported received. Run all checks: 6 of 6.
2. Back up now (download) pressed 2026-12-09: 13 notes downloaded; T12 Drive backup and restore passed.
3. README written (2026-12-09); keep its test table up to date.
4. All tests passed (2026-12-09). T5 passed as a Duet scheduled task (note 822, 17:33 ET); T6 not needed. T4 and T5 were run on Hussain's Duet. T9 was a live Mac session, not a scheduled Mac task.

## Known problems / lessons
- Pasting the key into Claude's "Request headers" value box failed (Claude sent 9 characters). Typing the key by hand worked. Tell Zainab to type hers.
- Claude in Chrome cannot open claude.ai Settings pages; the person must do connector steps.
- The `mcp` function logs refused attempts with lengths and a "key_kind" only, never key values.
- Pasting into Resend/Supabase fields works; only Claude's connector box failed.
- Code is pasted into the Supabase dashboard editor (no CLI on this Mac). After pasting, compare the SHA-256 of the editor text with the local file.
- Upload to GitHub: the web upload page accepts a folder path in the URL (/upload/main/<folder>), so no git credentials are needed. After uploading, compare each raw.githubusercontent.com file hash with the local file.
- Build pack says Supabase and GitHub should sit under a shared family email; the v2 notes changed GitHub to an organization owned by both. Supabase is under Hussain's login: invite Zainab as an owner of the Supabase organization.

## 2026-12-09 (evening): test phase closed out
- A second review found two mismatches with the report: check 3 only ever listed 110 notes (not 500), and check 5's saved detail held an email address readable through get_checks and on the page.
- Fix 1, `selfcheck` check 3: adds 500 notes through the mcp function (first 100 in one timed call, then 2 calls of 200), lists 500 in ONE call, fails if fewer than 500 come back or if it takes 10 s or more, deletes every 'self-check' note and confirms 0 are left. It already went through the mcp function (the same path Claude uses); that did not change.
- Fix 2: check 5 now reads "accepted by Resend, sent to the signed-in user, <Name>". The `alert` function replies with the person's name only (no address, no message id) and removes any address from error text. `selfcheck` removes any address from every check detail before saving. The page's alert line shows the name.
- Searched for the same problem: fire_log (0 rows with an address), notes and notes_restore_test (none), the mcp log line (key lengths only), fire details (no address). Left as is: the page shows the signed-in person their own address at the top and echoes the address they typed when sending a sign-in link (shown only on their own screen, never stored).
- Clean-up: deleted the 3 old check-5 rows that held an address (ids 5, 11, 17) in the SQL editor. 0 'self-check' notes left.
- Deployed `alert` (b17656128d8d) and `selfcheck` (b4e1868b9a05) through the dashboard editor, hashes checked before and after; Verify JWT still OFF on both.
- Tests: Run all checks 6 of 6 at 4:15 PM ET (check 3: "added 500 (first 100 in 334 ms), listed 500 in one call in 220 ms; total 1321 ms (limit 10000 ms); test notes left after clean-up: 0"; check 5: "accepted by Resend, sent to the signed-in user, Hussain"). get_checks through the connector returned the same text. Notes count 17 before and after. Secret scan clean; the only addresses in the repo are the send-only alerts sender, Resend's default sender and a you@example.com placeholder.
- Daily schedules: removed on Hussain's task (page now says "Via API"; API trigger kept, task Active). Zainab's confirmed removed: photo of her edit screen at 4:41 PM ET shows only the API trigger (her own trigger id), marked Active, with no Schedule line and nothing left to save.

## 2026-12-09 (later): T5 and T6
- T5: PASS for a Duet scheduled task on Hussain's account. A one-time Duet task, "Home Base scheduled test", ran at 5:33 PM ET on 2026-12-09 with nobody in the chat and wrote note 822 in the Shared space: "Duet scheduled task test" with the time (note confirmed in the database). Not yet shown: Duet's built-in check-ins, and Zainab's Duet. (Correction: the earlier "asked at 1:58 PM" was wrong. The message sent to Duet that afternoon asked only for the live note, #319; the check-in half was never sent.) T6 (the Google Sheet bridge) is not needed.

## Still open
- Duet's built-in check-ins, and Zainab's own Duet (T5 passed only as a Duet scheduled task on Hussain's account).
- T9: only partial. A proper T9 needs the Mac that will actually read messages, with WhatsApp (or texts/Telegram) signed in.
- T4 on Zainab's own Duet, and T2 on Zainab's account (T2 passed on Hussain's).

## Next stage
B3: settle the eight open questions with Zainab (build pack section 13). **No building until then.**
