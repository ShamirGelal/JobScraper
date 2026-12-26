# Internship Radar

[Eligibility filtering](docs/PHASE5.md) · [Monitoring and change history](docs/PHASE4.md) · [Employer discovery](docs/PHASE3.md) · [Ingestion](docs/PHASE2.md)

Get a Windows desktop alert when a watched employer publishes a matching U.S. internship. Search a local dashboard, filter VA, DC, MD and remote opportunities, and go straight to the posting. The project never submits applications.

## Start on Windows

1. Extract the ZIP if needed. Keep the project files together. Use Windows 10 or 11 with [Node.js 24 or later](https://nodejs.org/) and Windows PowerShell. No npm packages or API keys are needed for the default workflow.
2. Double-click **Start-Radar.cmd**. Leave the terminal open. The dashboard opens with saved matches while the first scan runs. The browser can be closed without stopping alerts.
3. Expand **Discovery sources** to see how many employers passed verification and where they came from. The monitor builds its watchlist in small batches. The initial scan saves existing matches quietly. Later scans send desktop alerts. Use **Ctrl+C** to stop.
4. To start automatically when you log in, you can put a shortcut to Start-Radar.cmd in your Windows Startup folder. Press Win+R and enter `shell:startup`. Remove the shortcut to undo this. The project does not change login settings on its own.

The monitor needs an awake PC, an interactive signed-in Windows session and an internet connection. It catches up on the next successful scan after sleep. Jobs that open and close while the monitor is asleep can be missed.

**Internship-Radar.html** is a separate offline preview from December 23, 2026. It contains leads from the [Simplify and Pitt CSC feed snapshot](https://github.com/SimplifyJobs/Summer2027-Internships/tree/2b3c2090935499ed04746556a76d07660091af56) and never starts monitoring. The live dashboard is **.radar/matches.html**. Refresh it manually while browsing results. It refreshes automatically near the top when the page is idle.

## Notifications

Use **Notifications on** or **Notifications off** in the live dashboard header. Switching off clears queued alerts and keeps scanning. Switching back on alerts you only about future openings. The setting survives restarts. An alert already being delivered can still arrive. Manual test alerts are separate.

Run `npm run dashboard` to change this setting on saved matches without fetching jobs or sending alerts. Starting the watcher automatically closes that standalone session. The switch connects to this computer only. If you restart Radar, refresh the page to reconnect. The static preview has no notification switch. If there are alerts waiting when you launch Start-Radar.cmd, you have 15 seconds to turn them off before scanning starts.

## Terminal commands

Run these commands from the project directory in PowerShell.

| Command | Result |
| --- | --- |
| `npm start` | Monitor continuously and print the dashboard path |
| `npm run notify` | Send one local test alert without fetching jobs |
| `npm run scan` | Run one scan, respecting failure backoff and the Firecrawl schedule |
| `npm run status` | Inspect source errors, pending notifications and saved matches |
| `npm run eligibility -- Appian` | Explain decisions for saved target roles, including exclusions. Omit Appian to check all employers |
| `npm run history` | Inspect the latest 100 changes to matches, including closures |
| `npm run boards -- priority greenhouse:appian high` | Save a polling priority locally. Choose high, normal, low or auto |
| `npm run boards -- list` | List known boards, state, interval, latest success and errors |
| `npm run discover -- --target 500` | Verify up to the first 500 additional employers in a bulk pass, keeping progress in SQLite |
| `npm run discover` | Continue to the configured goal of 1,000 and write **.radar/discovery.json** |
| `npm run validate:discovery` | Test live discovery in an empty in-memory database with Firecrawl off |
| `npm run validate:live` | Test each configured public board, requiring 50 employers and at least one success per configured platform |
| `npm run validate:recovery` | Check Workday and iCIMS feed coverage plus real employer descriptions on custom sites |
| `npm test` | Run offline tests, including source fixtures, eligibility, retries and restart behavior |
| `npm run benchmark` | Exercise 1,000 synthetic boards over 30 simulated minutes |
| `npm run validate:monitor` | Poll eight public boards twice, two minutes apart, with a test notification receiver |

Run only one monitoring or scanning process for each project folder. To update preferences, stop the monitor, edit **config.json** and restart. The watcher rechecks saved matches before delivering queued alerts, even if no board is due.

## Coverage and latency

| Source | Default interval | Purpose |
| --- | --- | --- |
| 8 high-priority employers | 2 minutes | Check these boards first when due |
| 88 other configured employers | 10 minutes | Monitor the rest of the configured watchlist |
| Up to 1,000 discovered employers | 30 minutes | Monitor verified boards in batches |
| [Simplify and Pitt CSC](https://github.com/SimplifyJobs/Summer2027-Internships) | 30 minutes | Wider U.S. coverage including other hiring platforms, subject to feed delays |
| Employer directories and internship repositories | Daily | Find current and past advertisers, Virginia employers and hiring startups |
| [Firecrawl search](https://docs.firecrawl.dev/features/search) | Daily, optional | Add leads to the same verification queue |

These are polling targets. Slow responses, throttling, retries and computer sleep can delay detection. A posting can close between checks. A feed may lag publication or retain a closed listing. Open **Recent changes to matches** on the dashboard to see new, modified, closed and reopened jobs. Choose **Recently changed** to sort current matches by the last change.

The employer integrations use [Greenhouse](https://developers.greenhouse.io/job-board.html), [Lever](https://github.com/lever/postings-api), [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api), Workday, Oracle Cloud, iCIMS and SmartRecruiters. The crawler requests public job data and follows supported board links. It does not sign into job sites. It reads the public feed across all available terms, including jobs outside these seven platforms. For feed-only employers in `customHosts`, the crawler also reads public JobPosting metadata or a complete job description section from the page. Check the source repository and season when recruiting rolls to the next year.

## Automatic discovery

Run `npm start` for gradual discovery. To fill the watchlist sooner, stop the monitor, run `npm run discover` once, then restart it. You can interrupt a bulk pass and resume it later. No account, cloud deployment or paid search is required.

The app reads public internship listings and business directories, recognizes supported hiring platforms, and verifies one posting directly on each candidate board. A verified employer may have no open internship. Only student roles enter the shared job catalog. Your profile determines which ones appear as matches.

The [discovery guide](docs/PHASE3.md) covers configuration, validation criteria, evidence and source attribution. Board leads include adapted data from [Dougal Paw](https://github.com/dougal-paw/ats-job-boards) under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

## Company registry

Use the board ID from the first column of `npm run boards -- list`. IDs are lowercase. Keep the original case of a site when adding it.

```powershell
npm run boards -- priority greenhouse:appian normal
npm run boards -- priority greenhouse:appian auto
npm run boards -- disable greenhouse:appian
npm run boards -- enable greenhouse:appian
```

The registry seeds from `config.json` and saves manual intervals, priority overrides and disabled boards in SQLite. Use `npm run boards -- add greenhouse example "Example" 7` with a real slug and company name for a custom seven-minute interval. An explicit priority overrides that interval until you select `auto`. A disabled employer can still appear in the public feed. Restart the watcher after editing the configuration.

| Provider | Example slug |
| --- | --- |
| greenhouse | `appian` |
| lever | `palantir` |
| ashby | `ramp` |
| workday | `wd1.myworkdaysite.com/recruiting/rlicorp/RLI_Corp_Careers` or `icf.wd5.myworkdayjobs.com/ICFExternal_Career_Site` |
| oracle | `edix.fa.us2.oraclecloud.com/CX_1` |
| icims | `careers-gdms.icims.com` or `careers.jhuapl.edu` |
| smartrecruiters | `LLNL` |

The app recognizes standard iCIMS boards, Jibe career portals and an explicit list of branded hosts in `src/identity.js`. It waits at least five seconds between requests to each branded iCIMS site. A feed link can still appear when a direct check fails. **Verify link** means that the employer or platform could not be reached. The link may be unavailable or out of date. The monitor preserves the last successful inventory and automatically retries failed sources.

## Storage and profiles

Close the Phase 1 watcher before upgrading. Make a backup of the closed `.radar/radar.sqlite` before the first Phase 2 scan. The migration keeps the previous jobs table, known opening dates and unsent alerts. To return to Phase 1, restore the backup with the monitor stopped.

Collection stores student postings and full available descriptions before applying profile rules. A direct board may require several polls to fill all details. The default `detailBudget` is 12 detail requests per board per sweep. Missing descriptions are marked for review and remain eligible for retry. A public feed link may have no description. Missing pay, publication time and remote status remain unknown.

`Store.catalog()` returns shared records including first and last detection times. `Store.listings(profile)` reads that profile's results without the descriptions. Additional profiles can be defined under `profiles` in the configuration, for example `{"second":{"graduation":"2028-05","classYear":2}}`. Only the default profile sends Windows alerts. Use fictitious profiles in public commits.

## Tune the search

The default profile is a first-year undergraduate graduating in May 2029. All U.S. terms are considered. The dashboard and alert queue default to **Newest postings first**. Radar uses the employer publication date or the feed date for feed-only listings. Jobs without a publication or feed date come last. Detection time breaks ties. Workday start dates do not count as posting dates. The optional priority sort favors the Virginia, DC and Maryland area, remote work, Summer 2027, unspecified terms and clear first-year signals. The dropdown filters work together with text search. Select **Newest discoveries** for the latest detections.

Use the **All eligibility** filter to see roles with **No conflicts found** or **Needs review**. Both groups can trigger alerts. Hard conflicts stay in the shared catalog for inspection with `npm run eligibility`. These labels describe the requirements Radar recognized. Always check the posting.

Use the optional ignored file `.radar/profile.json` for school and major aliases, internship history, and local overrides of graduation and class year. See the [eligibility guide](docs/PHASE5.md) for examples, privacy and limits.

The matcher uses title keywords for software, AI and machine learning, embedded systems, robotics, hardware, electrical and computer engineering, quantitative roles and early undergraduate programs. It checks explicit graduation, degree, class, school, major and internship restrictions when available. A generic job title can hide a relevant role. Missing eligibility information, ambiguous locations, citizenship or clearance requirements and class-standing preferences require review. A first-year signal is a clue, not an eligibility guarantee. Always read the original posting.

- Change `graduation` in YYYY-MM format, `classYear` or `preferredTerm` as needed.
- Add terms to `extraTitlePhrases` or `ignoreTitlePhrases`. Ordinary jobs still need an internship signal.
- Add employers by slug and display name inside the relevant provider in `boards`. For `https://job-boards.greenhouse.io/appian/jobs/8041237`, the slug is `appian`. Use the lowercase ID `greenhouse:appian` in `priorityBoards` or `lowPriorityBoards` to change the polling tier.
- Exclude a board from direct polling with an entry like `"greenhouse:appian"` in `blockedBoards`. Its jobs can still appear through the broader feed.
- Adjust the intervals, `discovery.batch` and `discovery.target` for your bandwidth. The crawler uses four polling workers and six discovery workers. It backs off failing sources and honors Retry-After.

## Optional Firecrawl discovery

The default run needs no key. Custom career pages use public JSON-LD and HTML first. Optional HTML rendering requires both Firecrawl to be enabled and a positive `firecrawl.customDetailBudget`. It defaults to zero. The top-level `customDetailBudget` limits public page requests per feed poll. It defaults to six. New leads take priority over retries. Only approved hostnames in `customHosts` are eligible.

1. Copy **.env.example** to **.env** and put your own API key in `FIRECRAWL_API_KEY`. Keep the key private. This project may reside in a synced folder, so an environment variable is another option.
2. Set `firecrawl.enabled` to `true` in **config.json**. Review the four queries and the results limit. Each query runs on its own daily schedule and may consume credits.
3. Restart. The crawler reads board links from search results and checks the employer API for actual openings. Search snippets alone never trigger a notification. Turn the flag off and restart to stop new searches. Previously verified boards remain in the registry until disabled or removed from selection.

## Reliability and troubleshooting

- **Timing.** The dashboard separates detection time from feed dates and employer publication dates. Greenhouse modification time is used for description caching only. Ashby supplies the last publication date. Lever may have no publication date. Source calendar dates are in UTC and detection times use your computer's time zone.
- **Identity.** SQLite tracks stable posting identifiers where available, with normalized URLs as a fallback. Shared Workday and tenant-specific URLs, or a feed and a direct board, should yield one alert for the same posting. Different job IDs can produce separate alerts for identical titles. Reposts under the same ID need two successful absent snapshots before a new alert. Failed scans preserve the previous snapshot.
- **Delivery.** Windows notifications use the PowerShell app identity. A small clickable desktop popup is the fallback if the toast service is unavailable. A delivery error stays queued for retry. Windows notification settings can suppress a toast after accepting it. Closing the monitor during delivery can cause a repeat. Use the dashboard as the persistent record.
- **Network failures.** If all sources report ENOTFOUND, check DNS or the network from the Windows session running the project. A failed first scan creates no baseline. A 404 often indicates a retired board slug. See **Source details** for individual failures. The monitor retries automatically. A one-time scan returns a nonzero exit code on a failed source or undelivered alert.
- **Storage.** The SQLite database and local HTML live under **.radar/**. Do not run two copies against the same synced database. Your sync provider may copy this folder. Optional searches and explicitly budgeted custom job URLs go to Firecrawl.
- **Project layout.** Board adapters live in **src/providers/** and feed discovery in **src/sources.js**, matching rules in **src/match.js**, polling in **src/scan.js**, persistence in **src/store.js**, Windows delivery in **src/notify.js** and **src/notify.ps1**, and rendering in **src/dashboard.js** and **src/dashboard.html**.
