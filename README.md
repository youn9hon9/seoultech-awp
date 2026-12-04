# seoultech-awp

**English** | [한국어](README.ko.md)

Advanced Web Programming Term Project — Seoul National University of Science and Technology

**A web application for creating a shared space and inviting people by URL without exchanging phone numbers or messaging IDs. It helps participants find a meeting time and place based on their schedules.**

[Live demo — hosted on Render](https://seoultech-awp.onrender.com/)

## 1. Author and Contributions

An individual project by [youn9hon9](https://github.com/youn9hon9), responsible for planning, requirements, implementation review, external service configuration, and deployment.

ChatGPT and Codex assisted with code writing and revisions. Their use for documentation, QA, and Figma integration is described in [Sources and AI Usage](#10-sources-and-ai-usage).

## 2. Features

| Feature | Current implementation |
|---|---|
| Accounts | Email registration and login, Google login, logout, password changes, and account deletion |
| Groups | Create, edit, and delete groups; manage multiple meetings per group; view members, upcoming meetings, and shared shortcuts |
| Invitations and permissions | Group/meeting invitation URLs and QR codes, host transfer, leaving, removal, and lifting rejoining restrictions. Every meeting participant must belong to its parent group |
| Timetable presets | Record busy periods in a weekly timetable. Event title, weekday, start time, and end time are required; location is optional. Applying the timetable to a meeting response does not change the original events |
| Time coordination | Submit availability in 30-minute slots; click/drag on desktop or select a date on mobile; see available, unavailable, and unanswered participants for each slot; let the host select and confirm a time on the availability board |
| Place coordination | Enter a venue manually or search and select a map pin. Departure addresses are required only when using the optional **AI Place Recommendation Helper** |
| AI Place Recommendation Helper | Temporarily use participants' departure addresses to compare public transit travel times and transfers, then link Gemini search candidates to Places and show hours, rating, rating count, relevant reviews, and supporting links |
| URL shortcuts | Add titled HTTPS links to groups or meetings, including Notion, Meet, GitHub, and Google Drive, and open them through shortcuts with service icons |
| User experience | Korean/English switching, responsive mobile layouts, and a separate temporary demo for each visitor |

The main flow is **join a group → join a meeting → coordinate the time → coordinate the place → confirm**. Outsiders must consent to group membership. Declining attendance is separate from leaving the group and preserves the confirmed time and place. Coordinating with new people after final confirmation requires a new meeting.

## 3. Tech Stack

| Layer | Technology and role |
|---|---|
| Frontend | HTML, CSS, JavaScript, hash-based navigation, and the `fetch` API. No frontend framework or bundling step |
| Backend | Node.js 22 or later, Express 4 |
| Database | SQLite, `better-sqlite3`, foreign keys, CHECK constraints, composite keys, transactions, and triggers |
| Authentication | `bcryptjs` with cost factor 12, `express-session`, Google Identity Services, and server-side ID token verification |
| Places and transit | Google Maps JavaScript API, Places API (New), and Routes API |
| AI | Gemini API with Google Search grounding, called from the server |
| QR codes | `qrcode-generator` |
| Testing and deployment | Node.js built-in test runner, Playwright, GitHub Actions, and Render |

The server checks sessions and permissions before accessing the database and external APIs. See [Technical Design](docs/project/05_기술설계.md) for the architecture (Korean).

## 4. Setup and Running

### 4.1 Run locally

**Node.js 22 or later** is required. The verified version is **22.23.5**, also specified in [.node-version](.node-version).

```bash
git clone https://github.com/youn9hon9/seoultech-awp.git
cd seoultech-awp
node --version
npm install
cp .env.example .env
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Paste the generated value after `SESSION_SECRET=` in `.env`. If `.env` already exists, edit the necessary entries instead of overwriting it. Do not commit the actual `.env` file or API keys.

```dotenv
SESSION_SECRET=replace_with_the_random_value_generated_above
PORT=3000
```

```bash
npm start
```

Open [http://localhost:3000](http://localhost:3000). The server refuses to start unless `SESSION_SECRET` is at least 32 characters long. No separate frontend build or database creation command is required: startup applies the schema and creates the default database at `.data/moa.db`. Stop the server with `Ctrl+C`.

Without external API keys, you can still use **email registration/login, group and meeting CRUD, timetables, availability responses and time confirmation, manual venue entry, shortcuts, invitations, and QR codes**.

### 4.2 Run the demo

```bash
npm run demo
```

Open [http://localhost:4173](http://localhost:4173) and choose the demo entry button (**데모 둘러보기** in Korean). This command generates a local session secret automatically. To change the port, set it in the launch environment, for example `PORT=4174 npm run demo`.

Sample data covers time coordination, place recommendations, confirmation, participant permissions, and an empty group. Each visitor has separate data that survives refreshes and is cleared on demo exit, after 30 minutes of inactivity, or after 2 hours. Regular account data is unaffected.

Without external keys, the demo uses example venues; configured keys enable live API calls. Sample people are fictional and departure locations are public facilities. See the [demo data notes](data/demo/README.md) (Korean).

### 4.3 Environment variables and external services

| Variable | Required when | Purpose / default |
|---|---|---|
| `SESSION_SECRET` | Running the app normally | Random session secret, at least 32 characters |
| `PORT` | Optional | `3000` for `npm start`; `4173` for the local demo launcher |
| `DB_PATH` | Optional | Regular account SQLite file; defaults to `.data/moa.db` |
| `GOOGLE_OAUTH_CLIENT_ID` | Using Google login | Web OAuth client ID. Register the app origin under authorized JavaScript origins |
| `GOOGLE_MAPS_API_KEY` | Using live place/transit search | Server key for Places API (New) and Routes API |
| `GOOGLE_MAPS_BROWSER_API_KEY` | Displaying/selecting map pins | Browser key for Maps JavaScript API; restrict it by website and API |
| `GOOGLE_MAP_ID` | Optional | Map ID; development default is `DEMO_MAP_ID` |
| `GEMINI_API_KEY` | Using live AI recommendations | Server-side Gemini key with access to Google Search grounding |
| `GEMINI_MODEL` | Optional | Code default: `gemini-3.5-flash-lite`. Check model availability for your account |

Google login verifies ID tokens and does not request Calendar permissions. The current implementation does not require an OAuth client secret or callback URL environment variable.

For the browser Maps key, allow the relevant URLs, such as `http://localhost:3000/*`, `http://localhost:4173/*`, and the deployed domain. Do not reuse the server key as the browser key. Restart the server after changing variables. API activation, quotas, and billing must be configured separately in each provider's console.

### 4.4 GitHub Codespaces and Render

Follow the same installation and environment-variable steps in Codespaces. Enable the existing proxy configuration for session cookies when using its HTTPS forwarded URL:

```bash
RENDER=true npm start
```

In VS Code, choose **Ports → 3000 → Open in Browser**. Do not set `RENDER=true` for local HTTP access. A complete run in a fresh Codespace still needs verification.

For Render, see [render.yaml](render.yaml) and the [deployment guide](docs/deployment/Render.md) (Korean).

## 5. API

Source: [server.js](server.js), [authentication routes](routes/auth.js), [group/meeting routes](routes/moa.js), and [place helper routes](routes/place-helper.js).

### Conventions

- Groups map to `projects` and meetings to `meetings`. Authentication uses the `connect.sid` session cookie; member, host, and ownership checks run on the server.
- JSON requests need `Content-Type: application/json`; state-changing requests also need `X-Moa-Request: 1`, including login, registration, and demo startup.
- Errors include `message` and, where applicable, `field` and `code`.
- Dates use `YYYY-MM-DD`. Times are minutes since midnight in **KST (UTC+09:00)**: `540` means 09:00.

### 5.1 Authentication, accounts, and demos

| Method | Path | Authentication / permission | Purpose |
|---|---|---|---|
| GET | `/api/health` | Not required | Check server health |
| POST | `/api/register` | Not required | Register with a name, email, and password |
| POST | `/api/login` | Not required | Email login and session regeneration |
| POST | `/api/login/google` | No session required; Google ID token required | Verify a Google token and log in |
| POST | `/api/logout` | Not required | Destroy the current session; end the demo if applicable |
| GET | `/api/me` | Logged in | Get the current user |
| GET | `/api/account` | Self | Get account type and owned groups/meetings |
| PATCH | `/api/account/password` | Self; email account | Verify the current password and change it |
| DELETE | `/api/account` | Self; reauthentication | Delete the account after resolving owned groups/meetings |
| POST | `/api/demo/start` | Not required | Start an isolated visitor demo or reuse the current one; `409` if logged in as a regular account |

### 5.2 Groups, meetings, and confirmation

| Method | Path | Authentication / permission | Purpose |
|---|---|---|---|
| GET | `/api/workspace` | Logged in | List joined groups and meetings |
| POST | `/api/projects` | Logged in | Create a group and register the creator as host/member |
| GET | `/api/projects/:id` | Group member | Get group details, members, meetings, and shortcuts |
| PATCH | `/api/projects/:id` | Group host | Edit group name and description |
| DELETE | `/api/projects/:id` | Group host | Delete the group and child data after checking `confirm_name` |
| POST | `/api/projects/:id/meetings` | Group member | Create a meeting and select participants from the group |
| POST | `/api/meetings/:id/join` | Group member | Join during time coordination; excluded users are blocked |
| GET | `/api/meetings/:id` | Meeting member | Get meeting details, participants, availability, and confirmation |
| PATCH | `/api/meetings/:id` | Meeting host | Edit the name and candidate date/time range; confirm any required response reset |
| DELETE | `/api/meetings/:id` | Meeting host | Delete a meeting after checking `confirm_name` |
| POST | `/api/meetings/:id/confirm-time` | Meeting host | Confirm the date, start time, and end time selected on the availability board |
| POST | `/api/meetings/:id/confirm-place` | Meeting host | Confirm a venue after the time has been set |
| PATCH | `/api/meetings/:id/confirmation` | Meeting host | Update the confirmed time and venue together |
| POST | `/api/meetings/:id/reopen` | Meeting host; never finally confirmed | Check `reset_decisions` and restart coordination; create a new meeting after final confirmation |
| PUT | `/api/meetings/:id/attendance` | Meeting member, self; time confirmed | Set boolean `attending` with the current `time_revision`; preserve membership and decisions |

### 5.3 Invitations and membership

| Method | Path | Authentication / permission | Purpose |
|---|---|---|---|
| GET | `/api/invites/:token/summary` | No login required; valid token | Expose only the invitation target names, scope, and closed status before login |
| GET | `/api/invite-options` | Member of the relevant group/meeting | Get available invitation scopes using `scope` and `id` |
| POST | `/api/invites` | Relevant member; host for reissue | Create, share, or reissue an invitation |
| GET | `/api/invites/:token` | Logged in; valid token | Preview an invitation before joining |
| POST | `/api/invites/join` | Logged in; valid token | Accept an invitation; require `confirm_group_join` for outsiders joining a meeting |
| POST | `/api/projects/:id/transfer-host` | Group host | Transfer hosting to a current member |
| POST | `/api/meetings/:id/transfer-host` | Meeting host | Transfer hosting to a current participant |
| POST | `/api/projects/:id/leave` | Group member other than the host | Leave the group and its meetings |
| POST | `/api/meetings/:id/leave` | Meeting member other than the host | Leave a meeting |
| DELETE | `/api/projects/:id/members/:userId` | Group host | Remove a member and prevent rejoining |
| DELETE | `/api/meetings/:id/members/:userId` | Meeting host | Remove a participant and prevent rejoining |
| POST | `/api/projects/:id/members/:userId/restore` | Group host | Lift the rejoining restriction; does not automatically add the member |
| POST | `/api/meetings/:id/members/:userId/restore` | Meeting host | Lift the rejoining restriction; does not automatically add the participant |

### 5.4 Shortcuts, timetables, and availability

| Method | Path | Authentication / permission | Purpose |
|---|---|---|---|
| POST | `/api/shortcuts` | Relevant group/meeting member | Add a shortcut with `scope`, `scope_id`, a title, and an HTTPS URL |
| PATCH | `/api/shortcuts/:id` | Relevant group/meeting host | Edit a shortcut |
| DELETE | `/api/shortcuts/:id` | Relevant group/meeting host | Delete a shortcut |
| GET | `/api/presets` | Self | Get personal timetables and their entries |
| POST | `/api/presets` | Self | Create a timetable |
| PATCH | `/api/presets/:id` | Owner | Change a saved timetable's year/semester metadata |
| DELETE | `/api/presets/:id` | Owner | Delete a timetable and its entries |
| POST | `/api/presets/:id/entries` | Owner | Add a busy event |
| PATCH | `/api/entries/:id` | Owner | Edit the title, weekday, times, and location |
| DELETE | `/api/entries/:id` | Owner | Delete an event |
| POST | `/api/meetings/:id/draft` | Meeting member; time coordination | Calculate a response draft from the user's timetable without submitting it |
| PUT | `/api/meetings/:id/response` | Meeting member; time coordination | Submit/update availability or a response with no available time |
| PUT | `/api/meetings/:id/origin` | Meeting member; time confirmed | **Legacy compatibility API:** save province/city/district in `departure_regions`. The current address form uses the helper API below |

The personal timetable screen shows the weekly timetable currently in use. The API/database retain the earlier semester-based preset structure, so the storage model and the options exposed by the UI differ.

### 5.5 Maps and the AI Place Recommendation Helper

| Method | Path | Authentication / permission | Purpose |
|---|---|---|---|
| GET | `/api/meetings/:id/places` | Meeting member; time confirmed | Search for real venues with `q` |
| POST | `/api/meetings/:id/place-details` | Meeting member; time confirmed | Get details for a Place ID selected on the map |
| GET | `/api/meetings/:id/place-helper` | Meeting member | Get helper status, the user's own departure point, aggregates, and recommendations |
| POST | `/api/meetings/:id/place-helper` | Meeting host; place coordination | Start the helper |
| DELETE | `/api/meetings/:id/place-helper` | Meeting host; place coordination | Stop the helper and clear temporary addresses/results |
| POST | `/api/meetings/:id/place-helper/points` | Meeting member; helper active | Search departure addresses and issue temporary selection tokens |
| PUT | `/api/meetings/:id/place-helper/origin` | Meeting member; helper active | Temporarily hold the user's own departure address in server memory |
| DELETE | `/api/meetings/:id/place-helper/origin` | Meeting member; helper active | Withdraw the user's own departure address |
| POST | `/api/meetings/:id/place-helper/regions` | Meeting host; all origins submitted | Compare transit travel to candidate areas |
| POST | `/api/meetings/:id/place-helper/regions/custom` | Meeting host; helper active | Add a Seoul station/area to the transit comparison |
| POST | `/api/meetings/:id/place-helper/spaces` | Meeting host; helper active | Link Gemini search candidates to Places and use hours, rating, rating count, and relevant reviews as recommendation evidence |
| GET | `/api/meetings/:id/place-helper/attribution` | Meeting member; helper active | Return search-provider attribution HTML; an exception to JSON, isolated from the app by a CSP sandbox |

## 6. Database Schema

The definitions are in [schema.sql](schema.sql), applied at startup by [database.js](database.js) and the [migration module](lib/migrate.js). The current schema version is **8**, with **19 application tables**, excluding SQLite internal tables.

### 6.1 Relationships

```mermaid
erDiagram
    users ||--o{ projects : owns
    users ||--o{ project_members : joins
    projects ||--o{ project_members : has
    projects ||--o{ project_exclusions : excludes
    users ||--o{ project_exclusions : excluded
    projects ||--o{ meetings : contains
    users ||--o{ meetings : hosts
    meetings ||--o{ meeting_members : has
    users ||--o{ meeting_members : joins
    meetings ||--o{ meeting_exclusions : excludes
    users ||--o{ meeting_exclusions : excluded
    projects o|--o| invites : group_scope
    meetings o|--o| invites : meeting_scope
    projects o|--o{ shortcuts : group_scope
    meetings o|--o{ shortcuts : meeting_scope
    users ||--o{ presets : owns
    presets ||--o{ schedule_entries : contains
    meeting_members ||--o| meeting_absences : attendance
    meeting_members ||--o| responses : submits
    responses ||--o{ availability_slots : contains
    meeting_members ||--o| departure_regions : legacy_origin
    meetings ||--o{ meeting_events : records
    meetings ||--o| place_helpers : enables
    place_helpers ||--o{ helper_origins : submission_flags
    meeting_members ||--o| helper_origins : submits
    place_helpers ||--o| helper_results : legacy_cache
```

Each `invites` or `shortcuts` row belongs to **exactly one group or meeting**. An XOR CHECK constraint enforces the two optional relationships shown in the ERD. Meeting participants must also belong to the parent group; triggers enforce that condition.

### 6.2 Tables and columns

Notation: `I` = SQLite `INTEGER`, `T` = `TEXT`, `?` = nullable, `PK` = primary key, and `UQ` = UNIQUE. Data columns without `?` are required; columns with defaults can be omitted when inserting. `id` is an integer primary key, and only `users.id` explicitly uses `AUTOINCREMENT`.

| Table | Columns and types | Main relationships, constraints, and defaults |
|---|---|---|
| `users` | `id I PK`, `name T`, `email T UQ`, `password_hash T`, `google_sub T? UQ`, `created_at T` | Unique email. Google accounts also store a bcrypt hash of a random value. `created_at` defaults to the current UTC time |
| `projects` | `id I PK`, `owner_id I`, `name T`, `description T`, `invite_generation I`, `created_at T` | `owner_id → users.id`; trimmed name length 1–80. Description defaults to `''`, invitation generation to 0 with range 0–6, creation time to current UTC |
| `project_members` | `project_id I`, `user_id I` | Composite PK `(project_id,user_id)`; group/user FKs. CASCADE on group deletion |
| `meetings` | `id I PK`, `project_id I`, `host_id I`, `name T`, `start_date T`, `end_date T`, `day_start I`, `day_end I`, `status T`, `confirmed_date T?`, `confirmed_start I?`, `confirmed_end I?`, `time_revision I`, `participants_locked I`, `place_name T`, `place_region T`, `place_description T`, `place_url T`, `place_is_example I`, `place_is_area I`, `invite_generation I`, `created_at T`, `expires_at I` | Group FK with CASCADE; host FK to `users`. CHECK constraints validate state, dates, times, and places. `place_is_area` indicates an area-only confirmation (0/1, default 0); `participants_locked` freezes membership after final confirmation (0/1, default 0). Place strings default to `''`; example flag, time revision, and invitation generation to 0; creation time to current UTC |
| `meeting_absences` | `meeting_id I`, `user_id I`, `created_at T` | Composite PK of both IDs and composite FK to `meeting_members` with CASCADE. Stores declined attendance; time defaults to current UTC. Clears the member’s helper origin and increments the recommendation revision |
| `meeting_members` | `meeting_id I`, `user_id I` | Composite PK `(meeting_id,user_id)`; meeting/user FKs. CASCADE on meeting deletion; parent group membership checked |
| `project_exclusions` | `project_id I`, `user_id I` | Composite PK; group/user FKs; CASCADE on group deletion. Prevents rejoining after removal |
| `meeting_exclusions` | `meeting_id I`, `user_id I` | Composite PK; meeting/user FKs; CASCADE on meeting deletion. Prevents rejoining after removal |
| `invites` | `id I PK`, `token_hash T UQ`, `share_token T?`, `project_id I? UQ`, `meeting_id I? UQ`, `expires_at I` | Exactly one scope FK, each with CASCADE and UNIQUE: one current invitation per scope. Stores a lookup hash and a token for resharing |
| `shortcuts` | `id I PK`, `project_id I?`, `meeting_id I?`, `kind T`, `title T`, `url T`, `description T` | Exactly one scope, each with CASCADE. Title length 1–80. `kind` stores the URL hostname, with no four-service limit. `kind` and description default to `''`; the server validates HTTPS |
| `presets` | `id I PK`, `user_id I`, `academic_year I`, `semester T` | User FK; UNIQUE `(user_id,academic_year,semester)`. Year 2000–2100; semester `1/summer/2/winter` |
| `schedule_entries` | `id I PK`, `preset_id I`, `title T`, `weekday I`, `start_min I`, `end_min I`, `place T` | Timetable FK with CASCADE. Title length 1–80; weekday 0–6; start 0–1439; end 1–1440 and greater than start. Location defaults to `''`. The API additionally enforces 30-minute increments |
| `responses` | `meeting_id I`, `user_id I`, `submitted_at T` | Composite PK; `(meeting_id,user_id) → meeting_members` with CASCADE. Submission time defaults to current UTC. No row means no response |
| `availability_slots` | `meeting_id I`, `user_id I`, `date T`, `minute I` | All four columns form the PK. `(meeting_id,user_id) → responses` with CASCADE. Minute range 0–1410, divisible by 30. A response with no slots means no available time |
| `departure_regions` | `meeting_id I`, `user_id I`, `province T`, `district T`, `time_revision I` | Composite PK `(meeting_id,user_id)` and meeting-member composite FK with CASCADE. **Storage for the legacy regional-origin API** |
| `meeting_events` | `id I PK`, `meeting_id I`, `code T`, `created_at T` | Meeting FK with CASCADE. Progress event code and creation time, defaulting to current UTC. Not a chat message table |
| `place_helpers` | `meeting_id I PK`, `generation T`, `revision I`, `started_at I` | Meeting FK with CASCADE. One helper per meeting; `revision` defaults to 1 |
| `helper_origins` | `meeting_id I`, `user_id I`, `province T`, `district T`, `point_json T`, `updated_at I` | Composite PK; helper FK and meeting-member composite FK both use CASCADE. Currently records **submission status and timestamp only**: region strings are `''`, and `point_json` is `'{}'` |
| `helper_results` | `meeting_id I PK`, `revision I`, `payload_json T`, `expires_at I` | Helper FK with CASCADE. **Legacy cache compatibility table**; current recommendations stay in memory. Existing rows are cleared at startup |

### 6.3 State and retention

- Meeting states are `collecting` (time coordination) → `origins` (place coordination) → `confirmed`.
- Meetings are deleted 7 days after the confirmed end time, or, without a confirmed time, 7 days after 24:00 KST on the last candidate date.
- Foreign keys, composite keys, CHECK constraints, and triggers enforce membership and data integrity. See [schema.sql](schema.sql) and [Technical Design](docs/project/05_기술설계.md) for details.

### 6.4 Departure addresses and temporary data

**This course demonstration cannot guarantee production-grade security and long-term address retention.** The AI helper therefore keeps departure addresses and coordinates in memory for up to 2 hours, not in SQLite, and clears them on venue confirmation, helper exit, or expiry. The final meeting venue is stored separately.

Individual addresses are hidden from other participants. Google receives data needed for maps and transit; Gemini receives aggregated travel data and public venue information. App-side deletion does not control external providers' retention.

For a production service, **saved departure presets** could be considered after establishing consent, security, retention, and deletion policies. They are not currently implemented.

## 7. Security and Testing

The app uses parameterized SQL, bcrypt, session/ownership checks, CSRF protection, login rate limits, and `textContent`/`value` for user strings.

### 7.1 Required course security tests

After `npm install`, run each command from the repository root. The scripts use **temporary databases and dynamically assigned local ports**. No app server needs to be running beforehand, and regular account data is not modified.

| Command | What it checks | Result on 2026-12-04 |
|---|---|---|
| `npm run test:invalid-login` | Unknown email and wrong password both return 401 with the same message; duplicate email returns 409 | 1 passed, 0 failed |
| `npm run test:ownership` | User B cannot read, update, or delete user A's private records | 1 passed, 0 failed |
| `npm run test:logout` | Reusing a pre-logout cookie returns 401 | 1 passed, 0 failed |

Verified on Linux with Node.js 22.23.5; tests are in [tests/moa.test.js](tests/moa.test.js). Run `npm test` for the server suite. Additional browser commands and results are in [package.json](package.json) and [08 QA](docs/project/08_QA.md) (Korean).

## 8. Known Limitations

- **Demo environment:** SQLite and in-memory sessions run on a single server. The free Render deployment may lose data on restart or redeployment.
- **External APIs:** Configuration, fees, quotas, and regional coverage can limit results. Recommendations do not guarantee opening hours, seating, or reservations.
- **Recommendation scope:** Up to 3 transfer-station candidates are compared, not all possible areas. The helper supports up to 20 departure locations and meetings within 100 days, and requires attending participants to submit addresses.
- **Unsupported features:** Custom permission roles, email verification, forgotten-password resets, and Google Calendar import. Email/password and Google accounts are not merged automatically.
- **Verification scope:** A fresh Codespaces environment, every device/browser, and concurrent load have not been tested.

## 9. Related Documentation

[Functional Specification](docs/project/03_기능명세.md) · [Technical Design](docs/project/05_기술설계.md) · [QA](docs/project/08_QA.md) · [Course Evaluation](docs/project/09_최종본_평가.md) · [Documentation Index](docs/README.md) — all in Korean.

## 10. Sources and AI Usage

### Application of course concepts

The project applies Express, bcrypt, session-based authentication, and ownership checks covered in class.

### AI tools and external resources

- **ChatGPT and Codex:** Used to draft documentation, run QA subagents to identify technical defects, and connect Figma designs with the app implementation.
- **Gemini:** Separately from development assistance, used inside the application to recommend venues using aggregated travel information and public search evidence.
- **Google documentation:** [Google ID token verification](https://developers.google.com/identity/gsi/web/guides/verify-google-id-token), [Maps API keys](https://developers.google.com/maps/documentation/javascript/get-api-key), [Places search](https://developers.google.com/maps/documentation/places/web-service/text-search), [Transit routes](https://developers.google.com/maps/documentation/routes/transit-route), and [Gemini search grounding](https://ai.google.dev/gemini-api/docs/google-search).
- **UI references:** [Claude Web screens on Mobbin](https://mobbin.com/explore/screens/2a9582ac-c6b3-42fb-814f-9b04a52d4424), [UI Prompt Library](https://uipromptlibrary.com/), and [NN/g Visual Design Principles](https://media.nngroup.com/media/articles/attachments/Principles_Visual_Design-A4.pdf). These informed navigation, hierarchy, and layout.
- **Icons and fonts:** Google Material Symbols ([license](public/images/material/LICENSE)) and Noto Sans KR ([OFL](public/fonts/OFL.txt)). Service icon sources are listed in the [icon notes](public/images/services/README.md).
- **Open-source packages:** Dependencies and versions are recorded in [package.json](package.json) and [package-lock.json](package-lock.json). QR codes use [qrcode-generator](https://github.com/kazuhikoarase/qrcode-generator). Libraries and assets remain subject to their respective licenses.
