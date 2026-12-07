# SpellBreak

**FSDP Assignment, Group C31: Preventing AI-powered scams (OCBC challenge)**

SpellBreak helps working adults (30–49) recognise, verify and respond to AI-powered scams, such as deepfake video calls, cloned voices, AI-written phishing messages and AI-made images, **before money or sensitive information is lost**.

It is a prototype: every person, account, message and payment in it is synthetic. No real customer data is used.

---

## Features

Status: **Live** = runs on the backend and database. **Prototype** = working screens with built-in sample data; the backend for it is planned for Sprint 2.

### SpellBreak platform (http://localhost:3000)

| Feature | What it does | Status |
|---|---|---|
| Register and log in | Customer and staff accounts, JWT in an HTTP-only cookie (Secure in production), passwords hashed with bcrypt. After 5 wrong passwords the email is locked for 15 minutes. Every page and API answer has security headers, so other sites can't show SpellBreak in a frame. | Live |
| Quick Scam Check: text, link or screenshot | A multi-agent AI (text agent + image agent) checks the content and returns one of three results: **Likely scam**, **Some scam signs** or **No common scam signs** (never "Safe"), with the tricks it found, AI signs and safe next steps. Red flags are underlined in the message. | Live (when logged in as a customer) |
| Privacy protection | Card numbers, NRIC/FIN numbers and OTPs are masked **before** anything is sent to the AI. Content is wrapped so instructions hidden inside a scam can't take over the AI. Only masked text is saved; uploaded images are not stored. | Live |
| Known AI-scam library | 10 common AI-scam types (cloned family voice, deepfake boss, fake police officer on a video call, deepfake investment pitch, fake friend asking for a code, and more) stored in the `ScamTypes` table, each with a one-line explanation and its usual tricks. Every check is matched to the closest type, and the result shows which of its usual tricks were found (`GET /api/scam-types` lists the library). | Live |
| Check history | Every check is saved to the `ContentChecks` table (`GET /api/checks/mine`) | Live |
| Quick Scam Check: voice or video | Upload a video call or voice note (up to 25 MB and 2 minutes). SpellBreak takes 6 frames and checks each one for face swaps and AI-made pictures with **Sightengine**, writes down what was said (Whisper) and checks it for scam tricks, then shows the result with the frames it checked and the reasons. Each file is scanned once and the answer is cached. The recording is deleted straight after the check. | Live (when logged in as a customer) |
| Call Context Check | 4 quick taps about a suspicious call, matched against known AI-scam patterns | Prototype |
| Verify with OCBC | One-time code a real OCBC officer can read back, safe call-back channels, and "verify the requester" for boss or family money requests | Prototype |
| Chat with Ollie | Ollie, the owl mascot, answers scam questions | Prototype |
| Reports | **Report to OCBC** from any flagged check (Quick Scam Check or the phone). The server builds the case from the saved check (risk score, scam type, red flags), so they can't be changed in the browser; the customer only chooses which evidence to send, and can add a note and the money at stake. The Reports page lists your reports with their status in plain words, what happened (the check, any paused transfer, OCBC's steps), and a summary to print or copy for a police report. Staff notes stay internal. | Live |
| Extension settings | Choose which features are on and how many warning signs trigger a Smart Pause | Prototype |
| Employee Triage Dashboard | Staff view of reported cases, open cases first with the largest amount at stake on top, filtered by status, with case details, actions and an audit trail | Live |
| Staff Analytics | Dashboard across all reported cases: weekly reports, money at stake, confirmed scams, time to triage, a trend you can switch between the last 30 days and month by month, money at stake by scam type, how long open cases have waited, cases that need attention, and the most common red flags | Live |

### Mobile banking demo (http://localhost:4000)

An OCBC-style banking app with SpellBreak built in. On a computer it shows inside a phone frame; on a phone it fills the screen. Log in with a customer account (see the demo logins below).

| Flow | Screens |
|---|---|
| Set up | E1: turn on SpellBreak and pick features. **Live**: saved to the customer's account |
| Transfer with Smart Pause | E2 transfer → E3 **Smart Pause** with the reasons from the customer's own history → E4 **Verify first**: paste a message or upload a screenshot, voice note or video call → E5 the real result → cancel, report to OCBC, or go ahead. **Live** |
| Verify first on its own | Check something before anyone asks for money, and report it. **Live** |
| Scan and pay with QR check | E6 take a photo of a PayNow QR or choose a picture of it → E7 the bank's payment page. SpellBreak asks what it is for and warns when the QR doesn't match (for example a "government fine" QR that pays a personal account). Cancel, report to OCBC, or pay. **Live** |
| Login Code Guard | E8 |
| Statement Shield | E9–E10 |

**Smart Pause** checks every transfer on the server against that customer's own history: a new payee, an unusual amount, a large share of the balance, and whether other customers reported the payee. It only pauses when enough signs stack up (2 by default; each customer can choose 1, 2 or 3 on the Extension page), or when the payee was reported. It never blocks: the customer can always go ahead, and normal payments go straight through.

**Verify first** runs the same live checks as Quick Scam Check, together with the paused payment. **Report to OCBC** sends a real case to the Employee Triage Dashboard and links it to the transfer, so that payee counts as reported for every other customer from then on.

The extension settings (on/off, features, signals before pausing) are saved to the customer's account, so the phone, the platform's Extension page and the server all use the same settings.

All money amounts (transfers, QR payments, money at stake in a report) must be in whole cents: S$10.236 is refused, not rounded. The phone's Back button moves between screens, and leaving a Smart Pause or QR warning with Back cancels the payment.

**QR check** reads the QR on the phone, then the server decides. It stops a QR that opens a website, a QR whose built-in checksum doesn't match (a sticker over the real one) and a payee other customers reported. For other PayNow QRs it asks what the payment is for and pauses when a government fine or a donation goes to a personal account. Paying makes a real transfer, reporting makes a real case on the staff dashboard, and every QR check is saved with what the customer chose. Test QR codes with made-up payees are at http://localhost:4000/samples/qr/.

**The SpellBreak module** (`mobile/js/spellbreak.js`, SCRUM-48) is what puts these checks on any banking page: one script with a `SpellBreak` object that loads the customer's settings, guards a transfer, checks a QR and shows the warning overlay. A page adds the script and calls `SpellBreak.guardTransfer(...)` or `SpellBreak.checkQr(...)`, with no browser extension needed.

Login Code Guard (E8) and Statement Shield (E9–E10) are still **Prototype** screens.

The same check also feeds the risk score on Quick Scam Check: when the customer fills in "About to pay someone?", the payment's own risk comes from their account history on the server, never from the browser.

---

## Tech stack

| Part | Technology |
|---|---|
| Backend | Node.js, Express 5 (CommonJS), MVC structure (models / controllers / middlewares) |
| Database | Microsoft SQL Server via the `mssql` package |
| Auth | `bcrypt`, `jsonwebtoken` (HTTP-only cookie), `cookie-parser` |
| Validation | Joi (requests), Zod (AI replies) |
| File uploads | Multer (in memory, never saved to disk) |
| AI | OpenAI API: `gpt-4o-mini` for text and image analysis with structured JSON output; Whisper (`whisper-1`) for speech-to-text in the AI spike |
| Frontend | HTML, CSS and JavaScript (no framework), Figtree font |
| Tools | GitHub, Jira (Scrum), Figma |

---

## Prerequisites

- **Node.js 20 or newer** (the current LTS version is recommended). Check with `node -v`.
- **Microsoft SQL Server** 2019 or newer (the free Express or Developer edition is fine), with **SQL Server Management Studio (SSMS)**.
- **Git**
- **An OpenAI API key** for the live AI check. Without one, you can run in mock mode (see step 4).
- **A free Sightengine account** for the deepfake scan (https://sightengine.com). Without one, you can run in mock mode (see step 4).

---

## Installation and setup

### 1. Clone the repository

```bash
git clone https://github.com/mingli3rd/FSDP-Assignment.git
cd FSDP-Assignment/SpellBreak/backend
```

### 2. Install the packages

```bash
npm install
```

This also downloads `ffmpeg-static`, which the deepfake scan uses to take frames and sound out of videos. You don't need to install ffmpeg yourself.

### 3. Set up SQL Server

1. **Allow SQL logins.** In SSMS, right-click the server → **Properties** → **Security** → choose **SQL Server and Windows Authentication mode**.
2. **Turn on TCP/IP.** Open **SQL Server Configuration Manager** → **SQL Server Network Configuration** → **Protocols** → enable **TCP/IP** (port 1433), then restart the SQL Server service.
3. **Create the database and a login.** Run this in a new SSMS query window (choose your own password):

   ```sql
   CREATE DATABASE FSDP;
   GO
   CREATE LOGIN FSDPuser WITH PASSWORD = 'your_sql_password', CHECK_EXPIRATION = OFF, CHECK_POLICY = OFF;
   GO
   USE FSDP;
   CREATE USER FSDPuser FOR LOGIN FSDPuser;
   ALTER ROLE db_owner ADD MEMBER FSDPuser;
   GO
   ```

4. **Create the tables.** Open and run `SpellBreak/database/schema.sql`, then `SpellBreak/database/seed.sql`.

   Then run `SpellBreak/database/migrations/scrum28_scam_library.sql`. **Every setup needs this, new or old.** It creates the `ScamTypes` table if it's missing and loads the known AI-scam library. It is safe to run again, and running it again also loads any library changes.

   If your FSDP database was made with an **older** `schema.sql` (before the AI check was added), also run `SpellBreak/database/migrations/scrum17_content_checks.sql` once. It adds the columns the AI check saves to.

   For the Employee Triage Dashboard:

   - If your FSDP database was made with a `schema.sql` from **before** the triage dashboard was added, run `SpellBreak/database/migrations/scrum25_triage_cases.sql` once. It adds the columns the dashboard uses to `Cases`. A fresh setup from the current `schema.sql` doesn't need it.
   - Run `SpellBreak/database/migrations/scrum25_triage_cases_seed.sql` to load the synthetic sample cases. It only inserts when the `Cases` table is empty.
   - Optional, for realistic demo data: run `SpellBreak/database/migrations/scrum25_analytics_demo_seed.sql`. It adds about 220 synthetic cases over the last 60 days, from 42 synthetic customers, handled by 4 synthetic triage officers, each with a full audit trail. It is safe to run again, and `scrum25_analytics_demo_remove.sql` takes it all out.

   For Smart Pause: if your FSDP database was made with a `schema.sql` from **before** Smart Pause was added, run `SpellBreak/database/migrations/scrum19_smart_pause.sql` and then `SpellBreak/database/migrations/scrum19_extension_settings.sql` once. They add the `BankAccounts`, `SavedPayees` and `ExtensionSettings` tables. Both are safe to run again.

   For the QR check: if your FSDP database was made with a `schema.sql` from **before** the QR check was added, run `SpellBreak/database/migrations/scrum49_qr_checks.sql` once. It adds the `QrChecks` table. It is safe to run again.

   For the deepfake scan: if your FSDP database was made with a `schema.sql` from **before** the deepfake scan was added, run `SpellBreak/database/migrations/scrum55_deepfake_cache.sql` once. It adds the `DeepfakeScans` table, which remembers each file's scan so the same file never uses up the free plan twice. It is safe to run again.

### 4. Create the `.env` file

In `SpellBreak/backend`, copy `.env.example` to a new file named `.env`:

```bash
copy .env.example .env      # Windows
cp .env.example .env        # macOS / Linux
```

Then fill in your values:

| Variable | What to put |
|---|---|
| `DB_SERVER`, `DB_PORT`, `DB_DATABASE` | Usually `localhost`, `1433`, `FSDP` |
| `DB_USER`, `DB_PASSWORD` | The SQL login from step 3 |
| `JWT_SECRET` | Any long random string |
| `OPENAI_API_KEY` | Your OpenAI key |
| `AI_MOCK` | `true` to test without a key (fake but predictable AI answers) |
| `SIGHTENGINE_API_USER`, `SIGHTENGINE_API_SECRET` | From your Sightengine dashboard (API keys page) |
| `DEEPFAKE_MOCK` | `true` to test the deepfake scan without Sightengine keys (fake but predictable scores) |

`.env` is in `.gitignore`. **Never commit it, and never share your API keys** in code, `.env.example`, screenshots or chats.

### 5. Create the demo accounts

```bash
npm run seed:demo
```

This creates the two demo logins below. It is safe to run again.

Then load the Smart Pause demo bank accounts:

```bash
npm run seed:pause
```

This creates Jason Tan, gives Jason and Alex a balance, saved payees and 6 months of synthetic transfers, turns their SpellBreak extension on, and adds a report about Apex Trading Pte Ltd (account 451-302-2291) from another synthetic customer. **Run it again before each demo** to reset both accounts.

### 6. Check the deepfake scan (optional)

```bash
npm run deepfake:sample
```

This sends Sightengine's own sample picture to the scan and prints the scores. Add `-- --video` to also make a 12-second test video in `SpellBreak/backend/samples/` that you can upload on Quick Scam Check.

**Only use synthetic or fictional recordings**, such as the provider's samples or videos the team made with fictional characters. Never upload real people's photos, videos or voices.

The free Sightengine plan allows 2,000 operations a month (500 a day). Each picture uses a few operations (the script prints how many), so one video uses about 6 times that. A file that was already scanned uses none.

---

## How to run the app

From `SpellBreak/backend`:

```bash
npm run dev
```

This starts both servers and restarts them when you save a file:

| URL | What it is |
|---|---|
| http://localhost:3000 | SpellBreak platform and API |
| http://localhost:4000 | Mobile banking demo |
| http://localhost:3000/api/health | Health check; shows `"status": "ok"` when the database is connected |

Other commands:

| Command | What it does |
|---|---|
| `npm start` | Same servers without auto-restart |
| `npm run mobile` | The mobile demo on its own (the API must already be running on port 3000) |
| `npm run seed:pause` | Resets the Smart Pause demo accounts (Jason and Alex) |
| `npm run deepfake:sample` | Checks that the Sightengine deepfake scan works with the provider's sample picture (add `-- --video` for a test video) |
| `npm test` | All Jest tests: unit and integration (no database or API key needed) |
| `npm run test:e2e` | The browser tests (see [Testing](#testing)) |
| `npm run spike` | Runs the AI on the sample scam messages in `backend/spike/samples` and saves an accuracy report to `backend/spike/results` (needs an API key) |

If a page still looks old after an update, press **Ctrl + F5** to reload without the browser cache.

### Try it

1. Open http://localhost:3000/login.html and log in as the demo customer.
2. Go to **Quick Scam Check**, keep the sample SMS and click **Check with Spellbreak**. This runs the live AI.
3. Open the **Voice or video** tab (or go to http://localhost:3000/scam-check.html?mode=video), upload the test video from step 6 and click **Check with Spellbreak** to run the deepfake scan.
4. Open http://localhost:4000, tap **Log in**, choose **Jason Tan** and enter `Demo@1234`. Tap **Pay**, choose **New payee**, enter `Lee Wei Ming`, account `027-912345-6`, amount `20000`, and tap **Transfer now**: Smart Pause stops it and says why. Tap **Verify first**, upload the test video from step 6, and tap **Check with SpellBreak**. Then **Cancel and report**: you get a real case number, and the case appears on the staff dashboard.
5. Pay **Mum & Dad** S$500 from Jason's saved payees: it goes straight through.
6. Still as Jason, tap **Scan & pay**, then **Choose a picture**, and pick `fake-ura-fine.png` (download it from http://localhost:4000/samples/qr/). Choose **Government fine**: SpellBreak warns that the QR pays a person. Tap **Report this QR** to get a case number. Then try `kopi-corner.png`, which pays a registered business and goes through.
7. Log in on the phone as **Alex Lim** and pay **Apex Trading Pte Ltd** (`451-302-2291`) S$4,800: Smart Pause also says another customer reported this account.
   Scan `fake-ura-fine.png` as Alex too: SpellBreak says another customer reported this payee.
8. Log out and log in as the demo staff account to see the Employee Triage Dashboard and **Analytics**. Staff accounts only see the staff portal; opening a customer page sends them back to it.

---

## Testing

There are three layers of tests. None of them need SQL Server, an OpenAI key or a Sightengine key.

| Layer | Where | What it checks | Run (from `SpellBreak/backend`) |
|---|---|---|---|
| Unit | `backend/test/controller`, `test/model`, `test/middleware`, `test/services` | Controllers, models (mssql mocked, BED style), Joi validators, the login middleware, privacy masking and the scam rules | `npm run test:unit` |
| Integration | `backend/test/integration` | The real `app.js` answering HTTP requests: login cookie, who can open which route, validation, error responses, Smart Pause, QR check and reports. Only the database and the AI are replaced. | `npm run test:integration` |
| End to end | `SpellBreak/e2e` | Playwright drives Chrome through the real pages on both sites: login, register, Quick Scam Check, reporting, staff triage, Smart Pause and Scan & pay. Each test also fails on any JavaScript error or unexpected API error. | `npm run test:e2e` |

The end-to-end tests start `e2e/fixture-server.js` themselves. It runs the real API and phone app on ports 3000 and 4000 with an in-memory database (filled by the same seed scripts) and the AI in its mock mode (`AI_MOCK=true`), so the results are the same every time. **Stop `npm run dev` first**, because it uses the same ports.

One-time setup for the end-to-end tests (needs Python 3.10 or later):

```bash
pip install -r ../e2e/requirements.txt
python -m playwright install chromium
```

Add `HEADED=1` (PowerShell: `$env:HEADED=1`) to watch the browser. To click around the test data yourself, run `npm run e2e:server` and log in as Jason, Alex or Nur Aisyah.

---

## Demo login credentials

Created by `npm run seed:demo` and `npm run seed:pause`. These are synthetic accounts for testing only.

| Role | Email | Password | Opens |
|---|---|---|---|
| Customer | `alex.lim@spellbreak.test` | `Demo@1234` | Home page; can run live AI checks. On the phone: S$7,950 balance |
| Customer | `jason.tan@spellbreak.test` | `Demo@1234` | On the phone: S$30,850 balance, 6 months of everyday transfers |
| OCBC staff | `nur.aisyah@spellbreak.test` | `Staff@1234` | Employee Triage Dashboard and Analytics |

You can also make your own account on the **Register** page; new accounts are customers. To turn an account into a staff account, run in SSMS:

```sql
UPDATE Users SET role = 'employee' WHERE email = 'your_email@here';
```

---

## Project structure

```
SpellBreak/
├── backend/
│   ├── app.js              all API routes, grouped by section
│   ├── mobile-server.js    serves the mobile demo on port 4000
│   ├── dbConfig.js         reads the database settings from .env
│   ├── controllers/        request and response handling
│   ├── models/             all SQL queries (parameterised)
│   ├── middlewares/        auth, Joi validation, image and media upload
│   ├── services/ai/        multi-agent AI: agents, prompts, privacy masking, result format
│   ├── services/deepfake/  deepfake scan: Sightengine client, frame and sound extraction, scoring
│   ├── services/riskRules.js  AI-scam rules and the final risk score with reasons
│   ├── services/scamLibrary.js  matches each check to the closest known AI-scam type
│   ├── services/smartPause.js   Smart Pause: compares a transfer with the account's own history
│   ├── services/qrCheck.js  reads PayNow QR codes and decides if one looks like a scam
│   ├── scripts/            seedDemoUsers.js, seedSmartPause.js, deepfakeSample.js
│   ├── test/               Jest: unit tests, and integration tests of the real routes
│   └── spike/              AI accuracy test (samples + results)
├── database/
│   ├── schema.sql          creates all tables
│   ├── seed.sql            synthetic scam scenarios
│   └── migrations/         updates for databases made with an older schema
├── e2e/                    Playwright browser tests and the fixture server they run against
├── frontend/               SpellBreak platform pages (HTML, css/, js/)
└── mobile/                 mobile banking demo
    ├── js/spellbreak.js    the SpellBreak module: settings, transfer guard, QR check, warning overlay
    └── samples/qr/         test QR codes (made-up payees)
```

---

## Team members and roles

| Member | Scrum role | Main areas |
|---|---|---|
| Goh Yeong Jong | Product Owner | AI security agent, Risk Explainer and safe actions, platform and mobile frontend |
| Matthias Wong | Scrum Master | Wireframes, shared UI layout, SpellBreak layer in the banking site, QR payment check, Login Code Guard |
| Tan Ming Li | Developer | Verify path (message checks) and deepfake scanning, Smart Pause, chatbot |
| Yeo Kee Hern Heemus | Developer | System design and database schema, Report and Evidence Locker, Employee Triage Dashboard |
| Joel Tan | Developer | Synthetic scam dataset, mascot design, UX copy, testing and demo script |
