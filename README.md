# Vibe Board

A personal productivity app: a kanban board with habits, goals, routines, a journal and a focus timer, plus an MCP server so Claude can read and update it from chat.

It is built for one person. There is no signup page, and the MCP server only ever acts for a single configured owner.

## Stack

- Next.js 16 (App Router) and React 19, deployed on Vercel
- Supabase for the database and sign-in, with row-level security on every table
- TanStack Query for tasks, boards and settings
- Tailwind CSS 4
- Installable as a PWA (service worker built by Serwist from `app/sw.ts`); an iOS shell can be built with Capacitor

## Running it locally

```bash
npm install
```

Create `.env.local` with at least the two Supabase values (see the table below), then:

```bash
npm run dev
```

Open http://localhost:3000 and sign in with a user that exists in your Supabase project.

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the dev server (frees port 3000 first) |
| `npm run build` | Production build |
| `npm test` | Run the test suite once |
| `npm run lint` | Lint |
| `npm run cap:sync` | Build the static export and sync it to the iOS project |

CI runs lint, typecheck, tests and build on every pull request and on `main`.

## Environment variables

| Variable | Needed for | Notes |
| --- | --- | --- |
| `NEXT_PUBLIC_SUPABASE_URL` | Everything | Supabase project URL |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Everything | Supabase anon key |
| `SUPABASE_SERVICE_ROLE_KEY` | MCP server, reminders | Server only. Never expose it to the browser |
| `MCP_OWNER_USER_ID` | MCP server | Your `auth.users` UUID. Only this user can approve a connection |
| `MCP_OWNER_TIMEZONE` | MCP server (optional) | IANA name such as `America/Toronto`. Decides what "today" means for habit tools |
| `CRON_SECRET` | Reminders | The reminders endpoint refuses to run without it |
| `NEXT_PUBLIC_VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT` | Reminders | Web push keys |
| `CALENDAR_ICS_URLS` | Today schedule (optional) | Private iCal links, such as Google's "secret address in iCal format". Separate several with spaces or commas |
| `ICLOUD_USERNAME`, `ICLOUD_APP_PASSWORD` | Today schedule (optional) | Your Apple ID and an app-specific password, for iCloud calendars over CalDAV |
| `DISCOGS_TOKEN` | Records: Discogs sync, editing and cover art (optional) | Personal access token from discogs.com → Settings → Developers. Server only |
| `GOAL_PLANNER_PROVIDER`, `GOAL_PLANNER_MODEL`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `GOAL_PLANNER_TIMEOUT_MS` | AI features (optional) | Server-side defaults; see below |

Set them in `.env.local` for local work and in the Vercel dashboard for production. A change in Vercel takes effect on the next deployment.

## Database

`supabase-schema.sql` creates the tables and their row-level security policies. Later changes live in `supabase/migrations/` and are applied by running each file in the Supabase SQL Editor:

- `2026-05-04-mcp-oauth.sql` adds the tables the MCP sign-in flow uses.
- `2026-11-15-indexes.sql` adds indexes. It changes no data and is safe to run more than once.
- `2026-12-19-records.sql` adds the `records` table for the vinyl collection. Run it before deploying this version: backups include records and fail if the table is missing.
- `2026-12-19-records-discogs-sync.sql` adds what syncing with Discogs needs. Run it after the one above.

Turn off new signups in Supabase (Authentication → Sign In / Up). The app has no signup page, but the Supabase API would still accept one.

## Records

The Records view lists a vinyl collection, with search (every word must match the artist, title, label, catalogue number, format, folder, notes or year), folder filters and sorting. **Import CSV** reads a collection export from Discogs or Plastic. Importing the same file again adds only records not already there, matched on Discogs release id, or artist and title when there is none. The year shown is the year of that pressing, as Discogs records it, not the album's original release.

**Sync** copies your Discogs collection (the account that owns `DISCOGS_TOKEN`) into the `records` table, and also runs by itself the first time you open Records after the app loads. Discogs is the master copy: new records are added, changed ones updated, and records removed from your Discogs collection are removed here. Records you imported from a CSV are matched to their Discogs copy by release, so they are not duplicated; ones Discogs has no match for are never removed by a sync. Purchase prices are kept, since Discogs does not have them. If a sync would remove more than half the synced records, it keeps them and asks first. Removing a synced record in the app only lasts until the next sync: remove it on Discogs. Only `MCP_OWNER_USER_ID`, when set, may sync.

**Edit** (open a record) changes it. For a synced record, rating, folder, media and sleeve condition and notes are saved to Discogs first and then here, so a sync keeps them; the folder and condition choices come from your Discogs account, and if Discogs refuses, nothing it refused is changed here. Artist, title, label, catalogue number, format and year belong to the Discogs release, so edit those on Discogs. Purchase price and currency are saved here only. Records not on Discogs can be edited in full.

Opening a record loads its genres, styles, country, original release year, tracklist and Discogs community counts from the Discogs release (when it has one), and an Apple Music link: the album itself when Apple's public search API finds the same artist and title in the Canadian store (searching by artist and title, then by title, then through the artist's album list), otherwise an Apple Music search. Details start loading when the pointer rests on a cover, and complete ones are kept in the browser for a week. **Play** opens a full-screen Now Playing view with the same details.

With `DISCOGS_TOKEN` set, the view also looks up cover art on Discogs for every record with a Discogs release id, about 60 a minute (Discogs' limit), and saves the image addresses. Each record is looked up once; one with no image on Discogs shows a placeholder. To look one up again, clear its `cover_checked_at` in Supabase. Images load from Discogs' servers.

## Claude MCP connector

The app serves an MCP server at `/api/mcp` with 17 tools covering tasks, boards, todos, notes, habits and records (`search_records`, read-only).

To connect from Claude: Settings → Connectors → Add custom connector, with the URL `https://<your-domain>/api/mcp`. Claude registers itself and sends you to a Vibe Board consent page. Sign in if asked, check that the address shown is Claude's, and choose **Allow**. Nothing is granted until you do.

To revoke access, set `revoked_at` on the rows in `mcp_oauth_tokens` (or delete them) in the Supabase dashboard.

Task tools accept a column id as the status (`backlog`, `todo`, `in-progress`, `complete`, or a custom column of that board) and map common names such as `done` onto them. Due dates are `YYYY-MM-DD`.

## Calendar on Today

The Today view can show your calendar events in a Schedule card. It is read-only and refreshes every 15 minutes. The server reads the calendars, so the links and password stay in Vercel and never reach the browser. Set any of these in Vercel (as Secrets) and redeploy:

- **Google:** in Google Calendar on the web, open the calendar's Settings and sharing, copy **Secret address in iCal format**, and add it to `CALENDAR_ICS_URLS`. One link per calendar. Anyone with that link can read the calendar, so treat it like a password.
- **iCloud:** create an app-specific password at account.apple.com (Sign-In and Security → App-Specific Passwords), then set `ICLOUD_USERNAME` to your Apple ID email and `ICLOUD_APP_PASSWORD` to that password. Every iCloud calendar with events is read.

Choose which calendars appear on Today under Settings → Calendar → Shown on Today.

## Reminders

`/api/notifications/cron` sends the daily reminder push. It returns 500 if `CRON_SECRET` is not set and 401 unless the request carries `Authorization: Bearer <CRON_SECRET>`.

Vercel's free plan runs a cron job only once a day, so `vercel.json` alone cannot send a reminder at the time you pick. To get reminders at your chosen time, run `supabase/reminders-cron.sql` once in the Supabase SQL Editor after filling in your domain and `CRON_SECRET`. It makes Supabase call the endpoint every 15 minutes. Do not commit a copy with the real secret in it.

## AI features

Subtask generation, clarifying questions, the goal planner, journal prompts and insights can use an LLM. Choose the provider, model, base URL and API key in the app under Settings → AI. The API key is kept on your device and sent only with AI requests; it is never saved to the database.

The server environment variables above act as defaults. A server API key is only ever sent to the server's own configured endpoint, never to a base URL supplied by the browser. With the provider set to `rules`, the goal planner uses built-in templates and needs no LLM.

## Backups

The database icon in the top bar opens Backup & Restore. Export downloads everything you have in the app as one JSON file. Restore reads such a file back into your account: rows that still exist are replaced with the backup's version, missing rows are added, and nothing is deleted. Every restored row is assigned to the signed-in account.

## Project layout

| Path | Contents |
| --- | --- |
| `app/` | Pages and API routes (`api/mcp`, `api/oauth`, `api/notifications`, AI routes) |
| `components/` | UI, grouped by feature |
| `hooks/`, `contexts/` | Data access and shared state |
| `lib/mcp/` | MCP tools and the OAuth stores |
| `lib/ai/` | LLM provider clients |
| `supabase/` | Migrations and the reminders schedule |
