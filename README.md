# MaintainX Calculator

An on-demand calculator for maintenance work orders. Press a button (or ask your Claude or Codex agent), it reads
your work orders from MaintainX, and it gives you the answers:

- What is our completion rate?
- Which departments and which kinds of work need help?
- What shows up the most? What is the priority mix?
- Is it time to hire maintenance staff, and what happens if demand grows or sites open?
- The same figures for any single site.
- A PDF you can hand to someone.

It is a calculator, not a system. It runs on your computer, stores nothing between runs, and **never writes to
MaintainX** (it only reads).

---

## What is in this repository

| File | What it is |
|---|---|
| This README | Setup, use, and how it works |
| [FORMULAS.md](FORMULAS.md) | Every equation, level by level (also inside the app under **How it works**) |
| [MAINTAINX-SETUP.md](MAINTAINX-SETUP.md) | One-page checklist for whoever administers MaintainX ([printable PDF](docs/maintainx-setup-sheet.pdf)) |
| [docs/staffing-methods.html](docs/staffing-methods.html) | Research: how operations leaders size a maintenance team |
| [AGENTS.md](AGENTS.md) | Instructions an AI agent follows when running the calculator |

## Get it

```bash
git clone https://github.com/Hope-IT-Team/maintainx-calculator.git
```

Or, on the GitHub page, **Code → Download ZIP**. To update a clone later, run `git pull` inside the folder, then restart
the calculator. The repository is private: you need to be given access.

## Contents

1. [What you need](#what-you-need)
2. [Set up (once)](#set-up-once)
3. [Use it](#use-it)
4. [Use it with an AI agent](#use-it-with-an-ai-agent)
5. [The report, page by page](#the-report-page-by-page)
6. [How the numbers are calculated](#how-the-numbers-are-calculated)
7. [Read this before you quote a number](#read-this-before-you-quote-a-number)
8. [Keys, data and privacy](#keys-data-and-privacy)
9. [Change the assumptions](#change-the-assumptions)
10. [When something goes wrong](#when-something-goes-wrong)
11. [For whoever maintains it](#for-whoever-maintains-it)

---

## What you need

| Thing | Why |
|---|---|
| A Mac | The double-click launcher, desktop app and Keychain are Mac features. (The command line also works elsewhere.) |
| [Node.js](https://nodejs.org), LTS version, 18 or newer | Runs the calculator. There are no other packages to install. |
| Google Chrome, Microsoft Edge or Chromium | Only to make PDFs. |
| A MaintainX API key | MaintainX, **Settings → Integrations → API Keys**. Your MaintainX plan must include the API. |

## Set up (once)

1. Put this folder somewhere it will stay, for example `Documents/maintainx-calculator`.
2. Double-click **`setup.command`**. It checks the two programs above, asks for your key (nothing shows as you
   paste; press Enter), checks that the key works, and builds **MaintainX Calculator.app** in your Applications folder.

If macOS says the file "cannot be opened because it is from an unidentified developer", right-click it, choose
**Open**, then **Open** again. This happens when the folder arrived as a download or zip.

Prefer the Terminal? From inside the folder:

```bash
npm run key:set
```

```bash
npm run check
```

```bash
npm run build:app
```

If you move the folder later, build the app again.

## Use it

Open **MaintainX Calculator** from Applications (or double-click `launch.command`). A dashboard opens in your browser
at `http://localhost:3400`.

**First time:** on **Data & settings**, enter **Maintenance staff (FTE)** (the people who actually do these work
orders; the hiring figures depend on it), keep **Look back** at **365 days**, and press **Pull from MaintainX**. Leave
the key box empty if you saved a key. A year of orders takes under a minute. After that, **Refresh data** at the top
pulls again.

**At the top of every screen:** pick **All sites** or one site, refresh, and **Export PDF** (saved in
`Documents/MaintainX Calculator/` and opened).

| Screen | What it answers | Its settings |
|---|---|---|
| **Overview** | Completion rate, open work, what needs your attention, departments, weekly flow, most common work, priority | What counts as "needs help": completion %, how old is old, share of old work, how slow is slow |
| **Hiring** | Hiring index, trigger, staff needed now and ahead, what drives it, month by month | Department counted, staff, sustainable orders per person, growth, new sites and size, look-ahead, backlog months, trigger level and months, effort weights |
| **Workload** | Technicians needed from hours of work (the usual way facilities teams size themselves), with a unit-ratio cross-check | Hands-on hours per kind of work (measured or estimate), a technician's year, preventive work, room turns, on-call, contractors, units |
| **How it works** | The same explanation as FORMULAS.md, inside the app, with your current figures filled into each equation | none |
| **Trends** | Weekly volume with forecast, and the three regression questions | Department, forecast length (4, 8 or 13 weeks) |
| **Sites** | Every site with its status, and the longest-waiting orders | Search, status, sort order |
| **Work types** | Every kind of work, most common, priority | Department, status, sort order |
| **Data quality** | Validation checks and control totals | Show or hide passed checks |
| **AI briefing** | Optional written draft | Key, model, question, privacy and spending limits |
| **Data & settings** | Connect and pull; what goes in the PDF | Look-back, staff, hours assumptions, PDF sections |

Settings boxes always show what produced the figures on screen. View choices are remembered in your browser; keys and
figures are not. Reloading the page keeps the figures until the calculator stops. **Clear data** removes them.

The layout follows the window: a side menu on a laptop, a top menu on a tablet or phone-sized window.

The desktop app stops itself after 60 minutes without use. `launch.command` runs until you close its window.

### Optional: AI commentary

The **AI briefing** screen takes an [OpenRouter](https://openrouter.ai) key. Pull a report, press **Preview what
will be sent**, read it, then **Send**. Only totals are sent (site names are replaced with "Site 1, Site 2" unless you
tick the box), routing asks for providers that do not collect or keep data, and there is a spending limit per run.
A number check flags any figure in the answer that was not in what was sent. Treat the text as a draft.

## Use it with an AI agent

Open this folder in Claude Code or Codex. The agent reads `AGENTS.md` and knows how to run it. Ask things like:

- "Run the maintenance report for the last year, we have 25 technicians, and save the PDF."
- "How is the Trebek Center doing?"
- "What if we open three large sites and demand grows 10%? Look 12 months ahead."
- "Which kinds of work have the most orders stuck over 30 days?"

**Save your key yourself first** (`npm run key:set`). The agent cannot do that step, and you should never paste a key
into a chat. The agent runs commands like these:

```bash
node cli.mjs report --fte 25 --pdf
```

```bash
node cli.mjs report --fte 25 --site "Trebek" --pdf
```

```bash
node cli.mjs report --fte 25 --new-sites 3 --size large --growth 10 --ahead 12 --json
```

`node cli.mjs help` lists every option. `--json` gives the agent the figures to work with.

What the agent prints (totals, site names, order numbers) is read by the AI service behind that agent. If that is not
acceptable for your data, use the page instead.

## The report, page by page

1. **At a glance.** The answers: completion rate, who needs help, what shows up most, priority, hiring signal. Then
   departments, where help is needed most, top kinds of work and the priority mix.
2. **Hiring signal and forecast.** The index, whether the trigger is met, staff needed now and ahead, what drives the
   index, and month-by-month history. (Not shown on a single-site report.)
3. **Trend and regression.** Weekly volume with a trend line, three questions answered with statistics, and a four-week forecast.
4. **Sites, kinds of work, longest-waiting orders.**
5. **Data checks.** Fifteen validation rules and control totals that must add up.

## How the numbers are calculated

The full set of formulas, level by level, is in [FORMULAS.md](FORMULAS.md). All dates, weeks and months are Pacific time.

### Basics

| Figure | Definition |
|---|---|
| Completion rate | Of the orders opened in the period (cancelled and skipped left out), the share that are Done now |
| Closed within 7 days | Of orders at least 7 days old, the share completed within 7 days of being opened |
| Open now / on hold | Open or In progress, any age; On hold counted separately |
| Open over 30 days | Open or In progress and created more than 30 days ago |
| Days to close | Median **calendar** days from created to completed. Not hands-on labor time |

### Department, kind of work, priority

Read from the category name, because the MaintainX priority field is mostly blank:

| Category | Department | Kind of work | Level |
|---|---|---|---|
| `M - Plumbing Standard` | Maintenance | Plumbing | Standard |
| `M - Cosmetic Urgent` | Maintenance | Cosmetic | Urgent |
| `M - Plumbing - LEVEL 2` | Maintenance | Plumbing | Level 2 |
| `IT - Standard IT` | IT | General | Standard |

`M` = Maintenance and `V` = Vendor are assumptions. Level names are shown as written; the calculator does not guess
how Level 1 or 2 rank against Urgent.

### Needs help / Watch / Keeping up

Warning signs: under 85% completed (10+ orders); a quarter or more of open orders older than 30 days (5+ open);
typical close time at least twice the overall median and 3+ days (10+ closed). Two or more = **Needs help**, one =
**Watch**.

### Hiring signal

A history-based model that needs no labor hours. It is computed for every full month in the period.

| Indicator | Value | Fine (0) | Monitor (50) | Over (100) | Weight |
|---|---|---|---|---|---|
| Completed vs submitted | completed ÷ submitted that month | 100%+ | 90–99% | under 90% | 30% |
| Backlog growth | change in orders open at month end | 0% or less | up to 10% | over 10% | 25% |
| Time to complete | month's median days ÷ good months' median | up to 110% | up to 130% | over 130% | 20% |
| Orders per person | (submitted ÷ staff) ÷ sustainable | up to 100% | up to 115% | over 115% | 15% |
| Volume growth | last 3 months ÷ 3 before, minus 1 | under 5% | 5–15% | over 15% | 10% |

- **Index** = weighted average of the scores (0–100). An indicator that cannot be computed is left out and the rest re-weighted.
- **Bands:** under 25 maintain; 25–49 monitor; 50–69 assess; 70–84 recommend hiring if sustained; 85+ priority assessment.
- **Trigger:** 70 or more for three months in a row.
- **Sustainable orders per person** = median of (completed ÷ staff) over months with 95%+ completion (at least three; otherwise all months).
- **Staff needed now** = (average submitted in the last 3 full months + extra backlog ÷ months to clear) ÷ sustainable.
  Extra backlog = open now (not counting on-hold) minus the typical month-end open count, so it errs low.
- **Forecast, month k** = demand × (1 + yearly growth × k ÷ 12) + new sites × orders per site a month
  (small, typical, large = your 25th, 50th, 85th percentile site).
- **Default growth** = straight-line trend of monthly orders, used only if statistically real (p < 0.05); otherwise 0.
- **Effort weights** (optional): major 3; HVAC 2.5; plumbing, electrical 2; doors, locks, hardware, appliances,
  painting, drywall, cosmetic 1.5; everything else 1.

### Regression

Ordinary least squares on weekly totals:

1. **Is weekly volume rising?** orders opened vs week number.
2. **Do we keep pace in busy weeks?** orders completed vs orders opened that week (1.00 = full pace).
3. **Are busy weeks slower?** share closed within 7 days vs orders opened that week.

Each shows the slope with its 95% range, R² (share of the swing the line explains), p (below 0.05 means unlikely to be
chance) and a caution when neighbouring weeks resemble each other (Durbin-Watson). It does not run with fewer than 12
usable weeks or on a pull that was cut off; early start-up weeks are dropped so they cannot fake a rise.
Correlation is not cause; holidays and season are not modelled.

### Labor hours (only if time is logged)

Hours come from logged time, else the order's estimate, else the typical logged time for its category. If one estimate
value covers 90% or more of estimates it is treated as a default and ignored. Utilization and a headcount-by-hours
table appear only when at least 30% of orders have usable hours.

### Data checks

Completed before created; created in the future; repeated default estimate; a time entry over 16 hours; done with no
completion date; completion date but not done; category not written "Dept - Type"; no category; no location; priority
blank; no due date; done with no logged time; open more than 90 days; done within 5 minutes of creation; possible
duplicate. Control totals show every row received and where it went.

## Headcount from hours of work

Open **Workload**, enter the hands-on hours one order of each kind takes, tick **Measured** where it came from timing
real work, and press **Save hours**. Add preventive work, room turns and on-call time under the screen's settings.
Time logged in MaintainX is used by itself once there are five finished orders of a kind. No headcount appears until
90% of orders have hours, and it is labelled a draft until most hours are measured and the other work is added.
From the command line: `node cli.mjs hours set "Maintenance · Plumbing" 2.5 --measured`.

## Set MaintainX up so the figures are good

The one-page checklist for whoever administers MaintainX is in [MAINTAINX-SETUP.md](MAINTAINX-SETUP.md).

## Read this before you quote a number

- **No logged labor time, no hours-based answer.** When this was built, completed orders had no logged time and
  nearly every estimate was the same one-hour default. Logging time on completion is the single biggest improvement.
- **The hiring signal is a signal.** The cut-offs and weights are proposals that have not been validated against real
  hiring outcomes. Do not build a case on one month; use the three-month rule.
- **It can never say you have too many people.** "Sustainable" is learned from your own team's months.
- **Learned from history, "staff needed" scales with the staff number you enter** and the index does not depend on
  it. It measures pressure, not how many people the work truly requires. Set the sustainable rate yourself for that.
- **It assumes today's headcount for every past month.** MaintainX does not give staffing history.
- **Count the right orders.** IT and vendor orders are not maintenance technicians' work. Orders with no category are
  not counted when you pick one department.
- **MaintainX keeps no status history.** Time on hold and reopen rate cannot be measured. Past month-end backlog counts
  everything not yet done at that date, including orders now on hold.
- **A cut-off pull** (over 25,000 rows or 5 minutes) says so at the top; older months are then incomplete.

## Keys, data and privacy

- A saved key lives in the **Mac Keychain** (item `maintainx-calculator`). Nothing in this folder prints it. Remove it
  with `npm run key:remove`. A key typed into the page is used once and not saved.
- Elsewhere, set the environment variable `MAINTAINX_API_KEY`.
- Only `GET` requests go to MaintainX. Order titles, descriptions, people's names, emails and phone numbers are never requested.
- The page works only on this computer (`127.0.0.1`). It has no sign-in: **do not expose it to a network.**
- Pulled orders are held in memory until **Clear** or until it stops. The only files written are the PDFs you ask for and
  `Documents/MaintainX Calculator/assumptions.json` (the hours and year settings you type; no work order data).
- PDFs contain site names and order numbers. Treat them as internal.
- Never commit PDFs, exports or keys to this repository (`.gitignore` covers the usual ones).

## Change the assumptions

| To change | Edit |
|---|---|
| What `M`, `V`, `IT` stand for | `DEPT_NAMES` in `lib/insights.mjs` |
| Needs-help rules, minimum weeks | `RULES` in `lib/insights.mjs` |
| Hiring weights, bands, trigger | `MODEL` and `SCORE` in `lib/hiring.mjs` |
| Effort weights | `complexity()` in `lib/hiring.mjs` |
| Pull ceiling | environment variable `MX_MAX_ORDERS` |
| Where PDFs go | environment variable `EXPORT_DIR` |

After any change run `npm test`, and tell whoever reads the reports that the rule changed.

## When something goes wrong

| You see | Do this |
|---|---|
| "No MaintainX key is saved" | `npm run key:set` |
| "MaintainX refused the key" | Copy the whole key again; confirm the account has API access; `npm run key:set` |
| "already running" | Just open http://localhost:3400. To stop it: `lsof -ti tcp:3400 \| xargs kill` |
| The desktop app does nothing or shows an error | Look at `~/Library/Logs/maintainx-calculator.log`; rebuild with `npm run build:app` (needed after moving the folder) |
| PDF fails | Install Google Chrome |
| Pull is slow or cut off | Choose a shorter period |
| "The hiring signal needs at least four full months" | Pull 180 or 365 days |
| A `.command` file will not open | Right-click → Open → Open |

## For whoever maintains it

```bash
npm test
```

Runs against a **fake** MaintainX and a fake AI service, with a temporary keychain: the maths (including textbook
regression values and the hiring model's worked examples), read-only behaviour, key handling, the PDF and the command
line. It does not prove the real services behave the same.

| File | What |
|---|---|
| `server.mjs` | local server for the page |
| `cli.mjs` | command line |
| `lib/mx-client.mjs` | reads MaintainX |
| `lib/kpi.mjs` | core figures |
| `lib/insights.mjs` | page-one answers, data checks, regression |
| `lib/hiring.mjs` | hiring signal and forecast |
| `lib/stats.mjs` | regression maths |
| `lib/pdf.mjs`, `lib/draw.mjs` | PDF export |
| `lib/key.mjs` | Keychain |
| `lib/ai.mjs` | optional AI commentary |
| `public/views.js` | every figure, for both the dashboard and the PDF |
| `public/app.js`, `index.html`, `style.css` | the dashboard |
| `public/print.css` | PDF layout |
| `test/` | checks and invented test data |
| `scripts/build-app.sh` | builds the desktop app |

API reference: `https://api.getmaintainx.com/v1/openapi.json`.

Internal to Hope the Mission.
