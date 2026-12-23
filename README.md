# Internship Radar

Get a Windows desktop alert when a watched employer publishes a matching U.S. internship. Search a local dashboard, filter VA, DC, MD and remote opportunities, and go straight to the posting. The project never submits applications.

## Start on Windows

1. Extract the ZIP if needed. Keep the project files together. Use Windows 10 or 11 with [Node.js 24 or later](https://nodejs.org/) and Windows PowerShell. No npm packages or API keys are needed for the default workflow.
2. Double-click **Start-Radar.cmd**. Leave the terminal open. The dashboard opens after the first scan. The browser can be closed without stopping alerts.
3. Check the source count and warnings. The first successful scan of each source saves existing matches quietly. Later scans send a desktop alert for each new match. Use **Ctrl+C** to stop.
4. To start automatically when you log in, you can put a shortcut to Start-Radar.cmd in your Windows Startup folder. Press Win+R and enter `shell:startup`. Remove the shortcut to undo this. The project does not change login settings on its own.

The monitor needs an awake PC, an interactive signed-in Windows session and an internet connection. It catches up on the next successful scan after sleep. Jobs that open and close while the monitor is asleep can be missed.

**Internship-Radar.html** is a separate offline preview from December 23, 2026. It contains leads from the [Simplify and Pitt CSC feed snapshot](https://github.com/SimplifyJobs/Summer2027-Internships/tree/2b3c2090935499ed04746556a76d07660091af56) and never starts monitoring. The live dashboard is **.radar/matches.html**. Refresh it manually while browsing results. It refreshes automatically near the top when the page is idle.

## Terminal commands

Run these commands from the project directory in PowerShell.

| Command | Result |
| --- | --- |
| `npm start` | Monitor continuously and print the dashboard path |
| `npm run notify` | Send one local test alert without fetching jobs |
| `npm run scan` | Run one scan, respecting failure backoff and the Firecrawl schedule |
| `npm run status` | Inspect source errors, pending notifications and saved matches |
| `npm test` | Run offline tests, including source fixtures, eligibility, retries and restart behavior |

Run only one monitoring or scanning process for each project folder. To update preferences, stop the monitor, edit **config.json** and restart. The next successful poll applies the changes.

## Coverage and latency

| Source | Default interval | Purpose |
| --- | --- | --- |
| 45 configured employers | 5 minutes | Priority boards on Greenhouse, Lever and Ashby |
| Up to 75 additional employers | 20 minutes | Direct boards discovered through relevant internship links in the feed |
| [Simplify and Pitt CSC](https://github.com/SimplifyJobs/Summer2027-Internships) | 30 minutes | Wider U.S. coverage including other hiring platforms, subject to feed delays |
| [Firecrawl search](https://docs.firecrawl.dev/features/search) | Daily, optional | Look for additional supported employer boards, up to 15 monitored at once |

These are polling targets. Network delays, long responses, throttling, retries and the 30-second scheduler can add time. An employer can change platforms or close a listing between checks. An aggregate feed can lag publication or retain a closed listing. No crawler can guarantee nationwide coverage or the exact instant every job opens.

The employer integrations use [Greenhouse](https://developers.greenhouse.io/job-board.html), [Lever](https://github.com/lever/postings-api) and [Ashby](https://developers.ashbyhq.com/docs/public-job-posting-api). The crawler requests public job data and follows supported board links. It does not sign into job sites. It reads the public feed across all available terms, including jobs outside these three platforms. A listing on another hiring system is visible only if the feed includes it. Check the source repository and season when recruiting rolls to the next year.

## Tune the search

The default profile is a first-year undergraduate graduating in May 2029. All U.S. terms are considered. The priority sort favors the Virginia, DC and Maryland area, remote work, Summer 2027, unspecified terms and clear first-year signals. The dropdown filters work together with text search. Select **Newest discoveries** for the latest detections.

The matcher uses title keywords for software, AI and machine learning, embedded systems, robotics, hardware, electrical and computer engineering, quantitative roles and early undergraduate programs. It checks explicit degree and graduation restrictions when available. A generic job title can hide a relevant role. Missing eligibility information, ambiguous locations, citizenship or clearance requirements and class-standing preferences require review. A first-year signal is a clue, not an eligibility guarantee. Always read the original posting.

- Change `graduation` in YYYY-MM format, `classYear` or `preferredTerm` as needed.
- Add terms to `extraTitlePhrases` or `ignoreTitlePhrases`. Ordinary jobs still need an internship signal.
- To prioritize an employer, add its board slug and display name inside the relevant provider in `boards`. For a URL such as `https://job-boards.greenhouse.io/appian/jobs/8041237`, the slug is `appian`. Keep existing entries and valid JSON commas.
- Exclude a board from direct polling with an entry like `"greenhouse:appian"` in `blockedBoards`. Its jobs can still appear through the broader feed.
- Adjust the three intervals and discovery limits for your bandwidth and the providers' published terms. The crawler uses four workers. It backs off failing sources and honors Retry-After.

## Optional Firecrawl discovery

1. Copy **.env.example** to **.env** and put your own API key in `FIRECRAWL_API_KEY`. Keep the key private. This project may reside in a synced folder, so an environment variable is another option.
2. Set `firecrawl.enabled` to `true` in **config.json**. Review the four queries and the results limit. Each query runs on its own daily schedule and may consume credits.
3. Restart. The crawler reads board links from search results and checks the employer API for actual openings. Search snippets alone never trigger a notification. To turn it off, set the flag to `false` and restart.

## Reliability and troubleshooting

- **Timing.** The dashboard separates detection time from feed dates and employer publication dates. Greenhouse modification time is used for description caching only. Ashby supplies the last publication date. Lever may have no publication date. Source calendar dates are in UTC and detection times use your computer's time zone.
- **Identity.** SQLite tracks stable posting identifiers where available, with normalized URLs as a fallback. The same posting seen through a feed and a board should yield one alert. Different job IDs can produce separate alerts for identical titles. Reposts under the same ID need two successful absent snapshots before a new alert. Failed scans preserve the previous snapshot.
- **Delivery.** Windows notifications use the PowerShell app identity. A small clickable desktop popup is the fallback if the toast service is unavailable. A delivery error stays queued for retry. Windows notification settings can suppress a toast after accepting it. Closing the monitor during delivery can cause a repeat. Use the dashboard as the persistent record.
- **Network failures.** If all sources report ENOTFOUND, check DNS or the network from the Windows session running the project. A failed first scan creates no baseline. A 404 often indicates a retired board slug. See **Source details** for individual failures. The monitor retries automatically. A one-time scan returns a nonzero exit code on a failed source or undelivered alert.
- **Storage.** The SQLite database and local HTML live under **.radar/**. Do not run two copies against the same synced database. Your sync provider may copy this folder. The app does not upload a résumé. Only the optional search queries go to Firecrawl.
- **Project layout.** Source adapters live in **src/sources.js**, matching rules in **src/match.js**, polling in **src/scan.js**, persistence in **src/store.js**, Windows delivery in **src/notify.js** and **src/notify.ps1**, and rendering in **src/dashboard.js** and **src/dashboard.html**.
