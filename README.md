# Second Brain AI — Your Life. Your Knowledge. Your Intelligence.

Second Brain AI is a personal productivity and intelligent knowledge platform: Next.js 14 + TypeScript + Tailwind + Supabase (PostgreSQL + Auth), with an automatic deadline-driven priority engine, dashboard, calendar, notifications, analytics, offline PWA, trash recovery, and a genuine AI Second Brain (Life Inbox, assistant, semantic memory and confirmed task breakdown).

## Quick start (local, 3 minutes)

```powershell
& "C:\Program Files\nodejs\npm.cmd" install
Copy-Item .env.example .env.local
& "C:\Program Files\nodejs\npm.cmd" run dev
```

```powershell
& "C:\Program Files\nodejs\npm.cmd" test
& "C:\Program Files\nodejs\npm.cmd" run build
& "C:\Program Files\nodejs\npm.cmd" run start
```

## Modes (honest, per spec §12)

| Mode | When | Storage |
|---|---|---|
| **Local mode** | No Supabase keys in `.env.local` | Browser `localStorage` only, per signed-in demo identity. Top bar shows an amber **“On this device”** banner. Good for trying the UI, **not** multi-device. |
| **Cloud mode** | Valid `NEXT_PUBLIC_SUPABASE_URL` + anon key | **Supabase PostgreSQL + Auth**. Tasks sync across devices, RLS-enforced. Banner disappears. |

The app **never claims** cloud persistence in local mode. It always labels the mode.

## Supabase setup (cloud persistence, ~10 min)

1. Create project at https://supabase.com → **Settings → API** → copy URL + `anon` key into `.env.local`.
2. **SQL Editor → New query** → paste `supabase/schema.sql` → **Run**. This creates `profiles, categories, tasks, subtasks, task_notes, notification_preferences, notification_logs`, indexes, RLS policies and the auto-profile trigger.
3. **Authentication → Providers**: Email is on by default. To enable **Google Sign-In**:
   - Use a Google Cloud **Web application** OAuth client dedicated to Supabase Authentication. Keep it separate from the Google Calendar client used by `GOOGLE_CLIENT_ID` below.
   - Authorized redirect URI: `https://<project-ref>.supabase.co/auth/v1/callback`
   - Paste the complete Client ID (it must end in `.apps.googleusercontent.com`) and the matching Client Secret into Supabase → Authentication → Providers → Google → Save.
   - Do **not** paste the Google Calendar client credentials here. The app never supplies the Sign-In Client ID from its own environment; Supabase stores and uses it server-side.
4. **Authentication → URL Configuration**: for production use Site URL `https://second-brain-ai-mindlab.vercel.app`; Redirect URLs must include
   `https://second-brain-ai-mindlab.vercel.app/login`, `https://second-brain-ai-mindlab.vercel.app/**`,
   `http://localhost:3000/login`, and `http://localhost:3000/**`. These are configured in the Supabase Dashboard, not app env vars.
5. Restart dev server, sign up at `/login` (email or **Continue with Google**), add a task, refresh, sign in on another device — data persists.

### Google Sign-In troubleshooting

- The login button uses `supabase.auth.signInWithOAuth({ provider: "google" })`. It does not read `GOOGLE_CLIENT_ID`; that variable is only for Google Calendar OAuth in `lib/google-calendar.ts`.
- The app sends the canonical production login URL from production deployments and `http://localhost:3000/login` during local development. If Supabase redirects production to `localhost:3000`, its live **Site URL** or **Redirect URLs** are wrong: Supabase rejected the supplied production redirect and fell back to the Site URL. Re-check the project ref and save the URL Configuration again.
- `Error 401: invalid_client` / “The OAuth client was not found” means the Client ID saved in **Supabase → Authentication → Providers → Google** is missing, truncated, or belongs to another OAuth client. Copy the exact full Client ID from Google Cloud Console and use the matching Client Secret.
- `Unable to exchange external code` (`unexpected_failure`) means Supabase received a Google authorization code but its server-side token exchange failed. Confirm the Supabase Google provider uses the **dedicated Sign-In** Client ID and its current matching Client Secret (not the Calendar credentials), verify there is no extra whitespace, then start a fresh sign-in. The app callback does not perform this exchange.
- Verify the Sign-In client has the Supabase callback URI `https://<project-ref>.supabase.co/auth/v1/callback` under **Authorized redirect URIs**. The Calendar client uses a separate OAuth client and `https://<your-app>/api/calendar/google/callback`.
- Run `npm run test:auth` for OAuth error, URL parsing, and production/local redirect-resolution tests.

### AI Second Brain setup

1. **Database**: run `supabase/migrations/20261110000000_prompt2_workspace.sql` first, then `supabase/migrations/20261110010000_prompt3_ai.sql` in the Supabase SQL Editor. For a fresh project, `supabase/schema.sql` now contains the complete Prompt 1 + 2 + 3 schema. Prompt 3 enables the `vector` extension, AI tables, `match_ai_memory_chunks` and the private `ai-inbox` storage bucket.
2. **Server environment** (Vercel Project → Settings → Environment Variables, or `.env.local`):
   - Required: `AI_API_KEY` (use a free Gemini or Groq key if you do not want to pay OpenAI).
   - Free Gemini example: `AI_PROVIDER=gemini`, `AI_BASE_URL=https://generativelanguage.googleapis.com/v1beta/openai`, `AI_NATIVE_BASE_URL=https://generativelanguage.googleapis.com/v1beta`, `AI_MODEL=gemini-3.5-flash`, `AI_VISION_MODEL=gemini-3.5-flash`, `AI_OCR_MODEL=gemini-3.5-flash`, `AI_TRANSCRIPTION_MODE=chat`, `AI_TRANSCRIPTION_MODEL=gemini-3.5-flash`, `AI_EMBEDDING_MODEL=gemini-embedding-001`, `AI_EMBEDDING_DIMENSIONS=1536`, `AI_FALLBACK_MODELS=gemini-3.6-flash,gemini-3.8-flash,gemini-3.5-flash-lite`.
   - Free Groq example: `AI_PROVIDER=groq`, `AI_BASE_URL=https://api.groq.com/openai/v1`, `AI_MODEL=qwen/qwen3.8-27b`, `AI_VISION_MODEL=qwen/qwen3.8-27b`, `AI_TRANSCRIPTION_MODEL=whisper-large-v3-turbo`, `AI_EMBEDDINGS_DISABLED=1` (Groq has no embeddings).
   - OpenAI example: `AI_PROVIDER=openai-compatible`, `AI_BASE_URL=https://api.openai.com/v1`, `AI_MODEL=gpt-4o-mini`, `AI_EMBEDDING_MODEL=text-embedding-3-small`.
   - Optional: `AI_TRANSCRIPTION_BASE_URL`/`AI_TRANSCRIPTION_API_KEY`, `AI_EMBEDDING_BASE_URL`/`AI_EMBEDDING_API_KEY` to mix providers, plus timeout/retry/rate-limit/upload settings.
   - Embeddings are truncated and renormalized to `AI_EMBEDDING_DIMENSIONS` (1536 by default) so Gemini's 3072-dimension vectors fit the pgvector column.
   - **Never** prefix AI keys with `NEXT_PUBLIC_`; they are server-only.
3. **Capabilities**: PDF/DOCX/text extraction is local on the server. Scanned PDFs fall back to Gemini native PDF OCR, images use the vision model, audio uses the transcription model (API endpoint or Gemini chat audio mode), and memory search uses embeddings. If a capability/model is unavailable, the UI states that honestly instead of faking a result.
4. **Limits**: uploads are 25 MB, direct browser-to-Supabase upload avoids Vercel request-body limits, and rate limits default to 12 requests/minute and 300/day per user.
5. **Security**: every AI table and storage path is owner-scoped by RLS. Prompt-injection content is treated as untrusted, AI cannot invent deadlines or execute actions, and created items require explicit review/confirmation.

### Email reminders & Google Calendar setup

1. **Database**: run `supabase/migrations/20261217000000_email_calendar.sql` in the Supabase SQL Editor (or use the full `supabase/schema.sql` on a fresh project). It adds `email_reminders`, reminder scheduling/cancellation triggers, a backfill for existing tasks, `google_calendar_connections` and `google_calendar_oauth_states`. Access is service-role only; RLS is enabled.
2. **Server environment** (Vercel Project → Settings → Environment Variables, or `.env.local`; never prefix these with `NEXT_PUBLIC_`):
   - `SUPABASE_SERVICE_ROLE_KEY` — required by cron/sync routes.
   - `CRON_SECRET` — random secret; Vercel Cron sends it as `Authorization: Bearer <secret>`.
   - `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` — Nodemailer SMTP settings (Gmail: `smtp.gmail.com`, port `587`, App Password).
   - `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GOOGLE_REDIRECT_URI` (e.g. `https://your-app.vercel.app/api/calendar/google/callback`).
3. **Reminder schedule**: reminders are created automatically when a task with a deadline is created/updated, at 7, 3, 1 and 0 days before the deadline at 09:00 in the user's profile timezone. Completing, cancelling, trashing or archiving cancels pending reminders; restoring/rescheduling re-creates them. `vercel.json` runs `/api/reminders/run` once daily at 03:30 UTC. **Vercel Hobby only allows daily cron jobs** — use Pro or an external scheduler for more frequent email runs. Push notifications are separate and use the external 15-minute scheduler documented below.
4. **Google Calendar**: in Google Cloud Console enable **Google Calendar API**, create a Web OAuth client with the redirect URI above, then add the credentials to env vars (separate from Supabase Google sign-in). In Settings → Google Calendar, click **Connect Google Calendar** and grant calendar access.
   - New tasks with a deadline are saved to Supabase first, then synced automatically. The event title is the task title, the description includes task notes/details, and the start uses the task deadline date/time in the user's profile timezone (or an all-day event when no time is set). Tasks without deadlines never create events.
   - Editing a task title, description, deadline date/time, completion status, archive/trash state or recurrence updates the existing event instead of inserting another. Deleting/trashing/archiving a task removes only the event created by this app.
   - The server reads tasks and OAuth connections with the service role scoped by the signed-in user id; access and refresh tokens never reach the browser. Sync failures keep the task safe and show a toast with **Retry**; Settings also has **Sync existing tasks** to add pre-existing tasks created before connecting or retry failed/stale syncs. That button only selects eligible tasks without an event id or with changes newer than the last sync.
   - Duplicate protection uses the stored `tasks.google_event_id`, Google private event metadata (`app=second-brain-ai`, `secondBrainTaskId`, `secondBrainUserId`), a search recovery for lost IDs, and a deterministic per-user/per-task insertion id to resolve concurrent inserts. Only events with matching ownership metadata are updated or deleted; unrelated personal events are never touched.
   - **Disconnect Google Calendar** first removes the user's server-side connection row, then best-effort revokes the stored refresh/access tokens and clears pending OAuth states. It never deletes Google Calendar events. The UI immediately switches to **Disconnected** and shows **Connect Google Calendar**; refreshing re-checks the live server state with caching disabled.
   - **Open Google Calendar** appears whenever the server integration is configured, connected or disconnected, and opens `https://calendar.google.com/calendar/u/0/r/month` in a new browser tab with `noopener noreferrer`.
   - No additional database migration is required beyond `20261217000000_email_calendar.sql`.
5. **Test reminders**: after signing in, use Settings → Email Reminders → send test email, or run `npm run test:reminders` for the schedule/content unit tests. Run `npm run test:calendar` for calendar ownership, disconnect, sync, duplicate prevention, failure/retry and isolation tests.

### Push notification scheduler (external, every 15 minutes)

Database prerequisite: `supabase/migrations/20261220000000_notification_reliability.sql` must be applied before deploying the push runner (already applied in the current production project).

`vercel.json` is intentionally unchanged. Do **not** create Vercel Schedules resources yet. Configure an external scheduler to call the push endpoint:

- **URL**: `https://<your-production-domain>/api/push/send`
- **Method**: `GET` (`POST` is also accepted)
- **Schedule**: every 15 minutes
- **Header**: `Authorization: Bearer <CRON_SECRET>`
- **Alternative header**: `x-cron-secret: <CRON_SECRET>`
- **Request body**: none
- **Timeout**: 60 seconds
- **Do not use** `?secret=` in production; it remains supported only for backward compatibility.

`CRON_SECRET` must already exist in the Vercel production environment. The endpoint returns `401` when the secret is missing or wrong, so no notification work runs unauthenticated.

The runner uses each user's `profiles.timezone` (default `Asia/Kolkata`):

- **Daily summaries** fire once per configured `push_slots` entry (default `06:00`, `12:00`, `18:00`) and only when `daily_summary = true`.
- **Deadline push reminders** fire for 7, 3, 1 and 0 days remaining after 09:00 local time, once per task/deadline/day, and only when that day is present in `days_before`.
- `enabled` and `push_enabled` must both be true; a user with no device subscription is skipped.
- Deduplication uses `notification_logs.dedupe_key`. Failed deliveries stay pending and retry on later runs, up to 3 attempts. A notification is marked `sent` only after at least one device accepts it.

Example cron-job.org configuration: create a job with the URL above, `GET`, every 15 minutes, add the `Authorization` header, and enable it. Keep the job enabled during the testing window; a missed 15-minute run can still be caught by the next run for deadline reminders and by the 45-minute summary window.

### Activity notifications (real-time)

Database prerequisite: apply `supabase/migrations/20261220010000_activity_notifications.sql` after the push reliability migration. It adds the per-user activity preference columns to `notification_preferences`.

Activity notifications reuse the same VAPID keys, `push_subscriptions` table, service worker, and `notification_logs` table. Each event is sent only to the signed-in user who performed it, after the database write succeeds:

- **Task created**: triggered after a new task is saved to Supabase.
- **Note created**: triggered after a smart note or task note is saved to Supabase.
- **Task completed**: triggered after a task is saved as completed.
- **AI tasks prepared**: triggered server-side after AI Life Inbox extraction succeeds and produces one or more tasks for review; captures stay in `needs_review` for approval.

Settings → **Activity notifications** has a master toggle plus four independent toggles persisted in `notification_preferences`. Events are deduplicated in `notification_logs` with an `activity:*` dedupe key. Activity delivery is at-most-once: the dedupe log is claimed before sending, partial failures are not retried to avoid duplicate notifications, and expired subscriptions are removed. No client code receives VAPID private keys or the Supabase service-role key.

### Trash lifecycle and profile photos

Database prerequisite for cloud sync: apply `supabase/migrations/20261221000000_trash_and_avatars.sql` in the Supabase SQL Editor after the earlier migrations. On a fresh project, `supabase/schema.sql` already includes the same changes. No new environment variables are required.

- Adds `trashed_at` to `projects`, `notes` and `saved_links` (tasks already have it) plus per-user indexes.
- Adds `profiles.avatar_path` and a **private** `avatars` Storage bucket with a 2 MB limit, JPEG/PNG/WebP allowed types, and owner-only insert/read/update/delete policies scoped to `<user-id>/...`.
- Trash is explicit: nothing is erased automatically and there is no 30-day auto-purge. Restore is always available; permanent delete and Empty Trash are only allowed for items already in Trash.
- Profile photos upload to the private bucket, are displayed through short-lived signed URLs, and old uploads are removed after replacement. Local browser mode stores the photo in `localStorage` and reports clearly if browser storage is full.
- The migration is safe to run more than once; it does not drop tables or delete data. Take a backup first, per the section below.

Verification: `npm.cmd run test:avatar` and `npm.cmd run test:data` cover image validation, Trash-only permanent deletion, relationship cleanup and migration/schema alignment without connecting to Supabase.

### Backup & restore

- **In-app**: Settings → *Export JSON backup* (full) / *Export CSV* / *Import CSV·JSON* (validates + skips duplicates by title+deadline).
- **Supabase**: Dashboard → Database → Backups (daily on paid plans; manual `pg_dump` anytime):
  `pg_dump "postgresql://postgres:[pw]@[ref].supabase.co:5432/postgres" -t public.tasks -t public.categories -t public.subtasks -t public.task_notes > taskflow-backup.sql`
- **Restore**: SQL Editor → paste backup, or in-app Import.
- Long-term availability depends on your Supabase project status + backups. Never rely on a single copy.

## Priority engine (spec §5, single source of truth: `lib/priority.ts`)

Calendar days = `deadline_date − today_in_user_timezone` (`Asia/Kolkata` default, changeable in Settings).

| Days remaining | Priority |
|---|---|
| Overdue / today / 1–4 | **Critical** |
| 5–10 | **High** |
| >10 / none | **Normal** |

- Recalculated on create, on deadline edit, on app load, and every 30s + on tab-focus (midnight rollover, case 10).
- Same function powers dashboard, lists, search, calendar, analytics, notifications.
- Labels: “Overdue by 2 days”, “Due today”, “Due tomorrow”, “Due in 6 days”, “No deadline”.
- Color is **never the only signal** — icon + text label always accompany it.

## Features checklist

- [x] Overview dashboard (greeting, 6 live KPIs, Today’s Focus urgency-sorted, 7-day list, 14-day chart, per-section progress)
- [x] My Day (overdue + due-today + focus picks + Focus mode one-task view + daily limit)
- [x] Upcoming (chronological 30-day groups), Critical (overdue+≤4d), High (5–10d), All (filter/sort/list+compact), Completed (date filters), Trash (restore / permanent with confirm)
- [x] Sections CRUD + archive + safe delete (move-to or trash, never silent)
- [x] Task CRUD + status + subtasks/checklist + notes + tags + start date + time + estimates + focus flag + archive + duplicate
- [x] Global search palette (Ctrl/⌘+K or `/`), Quick Add (N), Esc closes
- [x] Month calendar (deadline dots/cards, click-date to create, click-task to open, legend with labels)
- [x] Reminders: in-app center + optional Browser Notifications (permission-gated), configurable days-before, idempotent per day+task+kind; cloud email reminders scheduled at 09:00 local time via Vercel Cron
- [x] Analytics (created vs done, rate, 8-week bars, priority pie, pending-by-section, avg completion, empty states)
- [x] AI Life Inbox: text, URL, PDF, DOCX, text file, image and audio capture with private storage, real processing states, editable extraction review and explicit approval before creating tasks/notes
- [x] Multilingual validated extraction (English, Hindi, Marathi) with source-backed deadlines only; app priority engine remains authoritative
- [x] Persisted AI Assistant with workspace context, citations, conversation history, and confirmed create-task/create-note/update-task actions
- [x] AI Memory: chunked embeddings, semantic search, source links, manual memories, deletion, and accepted/suggested AI connections
- [x] Task-detail AI breakdown with editable suggestions and explicit confirmation before adding subtasks
- [x] Settings (name, theme dark default + light, timezone, date format, sort, focus limit, reminders, AI language/auto-index/status, export/import, sign-out, erase-local with DELETE confirm)
- [x] Auth: Supabase Auth in cloud mode; clearly-labeled local demo identity otherwise
- [x] RLS owner-only policies on every table; anon key only in frontend (never service-role)
- [x] No silent deletion: completed/overdue/archived/trashed are retained until explicit permanent delete
- [x] Server-side email reminder scheduler for closed-browser delivery (Vercel Cron + SMTP; see setup above)
- [ ] Server-side push scheduler for closed-browser push (requires Vercel Cron / Supabase pg_cron — documented, not faked)
- [x] Google Calendar one-way task sync (OAuth connect/disconnect, automatic create/update/delete for owned events, manual sync/retry, owned-event safety)
- [ ] Recurring engine UI (data model `recurrence` exists; next occurrence auto-created on completion; full cron UI is a follow-up)

## Mobile app (installable PWA)

The site is a full PWA — no app store required.

- `public/manifest.webmanifest` — name, icons (any + maskable), shortcuts, standalone display.
- `public/sw.js` — app-shell caching, cache-first static assets, offline fallback (`public/offline.html`). Never caches Supabase/auth traffic.
- `components/install-app.tsx` — captures `beforeinstallprompt`, triggers the native install prompt, and falls back to platform instructions (Safari share sheet on iOS, Chrome menu on Android/desktop).
- Install entry points: mobile topbar download icon, mobile drawer, desktop sidebar, and the login page.

**Install on a phone:** open the deployed URL → tap **Download app** → Android Chrome shows the native install dialog; iPhone Safari → Share → **Add to Home Screen**. The app then opens full-screen with its own icon and works offline.

Brand assets live in `public/icons/` (`icon-192`, `icon-512`, `icon-maskable-512`, `apple-touch-icon`, favicons) plus `app/icon.png` and `app/apple-icon.png`; social preview is `public/og.png`.

## Deployment (Vercel + Supabase)

1. Push to GitHub (no `.env*` — `.gitignore` covers it).
2. Vercel → New Project → import repo → add env vars `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_APP_URL=https://your-app.vercel.app`, plus server-only `AI_API_KEY`, `AI_BASE_URL`, `AI_MODEL` and `AI_EMBEDDING_MODEL` (see AI setup above).
3. Deploy → open `https://your-app.vercel.app/login` → sign in → tasks sync everywhere.
4. Supabase → Auth → URL Config → add the Vercel URL.

## Project structure

```
app/                routes (page.tsx per view) + layout + globals.css
  my-day/ upcoming/ critical/ high/ all/ completed/
  categories/ categories/[id]/ calendar/ analytics/ settings/ trash/ login/
  inbox/ assistant/ memory/              Prompt 3 AI surfaces
  api/ai/                                 status, inbox, process, chat, memory, relationships, breakdown
components/         app-shell, task-row, task-list, quick-add, task-detail,
                    priority-badge, empty-state, ai-status-banner
lib/                types, priority (engine), store (data+auth+notifs),
                    supabase, validation (zod), utils
lib/ai/             config, provider, server, files, mime, extraction, memory,
                    assistant, temporal, schemas, client, types
supabase/schema.sql full Postgres schema + Prompt 2/3 extensions + RLS + triggers
supabase/migrations/ Prompt 2 workspace and Prompt 3 AI migrations
scripts/run-priority-tests.js  priority/label acceptance tests
scripts/run-ai-tests.mjs       AI schema, safety and MIME tests
scripts/run-reminder-tests.mjs email reminder scheduling/content tests
scripts/run-google-calendar-tests.mjs Google Calendar disconnect, sync, retry and ownership tests
vercel.json                    Vercel Cron config for /api/reminders/run
```

## Testing (§17)

- `npm test` — 10 priority cases + 4 label cases (yesterday→critical/overdue … 11d→normal, no-deadline→normal, edit recalculation, midnight rollover logic) plus AI validation cases and email reminder scheduling/content cases.
- `npm run test:ai` — extraction/deadline safety, assistant actions, task breakdown limits, temporal-cue guard and upload MIME inference.
- `npm run test:reminders` — reminder schedule, leap-day math, remaining-day labels, email content and HTML escaping.
- `npm run test:calendar` — disconnect confirmation/revocation, OAuth state cleanup, event payload/timing/timezone, no-deadline skipping, updates/duplicate prevention, ownership/personal-event safety, failure/retry recovery, concurrent insert recovery, user isolation and existing-task selection.
- Manual Google Calendar flow: connect, create a dated task and verify its event; create an undated task and verify no event; edit the deadline and verify the same event updates; trash/restore; disconnect and verify immediate + refreshed Disconnected state with existing Google events preserved; reconnect and create another task; sync existing tasks and verify no duplicates; test with two accounts.
- Manual: create/edit/complete/archive/delete/restore, sections CRUD + move-on-delete, refresh persistence, sign-out/in, second device (cloud mode), filters/sorts, timezone change (Settings → try Asia/Kolkata vs UTC near midnight), calendar click-flows, import/export round-trip.
- Prompt 3 manual flow: run both migrations, configure AI env, capture each source type, confirm deadlines are source-backed, approve selected tasks/notes, verify memory search, apply an assistant action only after confirmation, accept/reject a connection, and generate a task breakdown without auto-saving it.
- Email/calendar manual flow: apply `20261217000000_email_calendar.sql`, configure SMTP + Google env, send a test email, create/edit/complete/delete a dated task and confirm reminders + owned calendar events follow it; confirm unrelated calendar events are untouched.
- AI health check: authenticated `GET /api/ai/status` must report `configured: true`; missing tables return the honest “Run the Prompt 3 AI migration” message instead of fake data.
