# Phase 3 · Automatic employer discovery

The monitor looks for employers before matching any particular student's preferences. A board joins the registry only after the app reads a usable job from the employer's hiring platform. The discovery goal is 1,000 additional employers. Only the matching step decides whether a particular posting is suitable.

## Run it

Use Node.js 24 or later in the project directory. The default setup uses public sources, Windows alerts and local SQLite. No npm dependencies, paid searches or AWS resources are needed.

- **Everyday use** — Run `npm start` or open **Start-Radar.cmd**. Each cycle checks up to eight leads and polls the watchlist. Open **Discovery sources** in the dashboard to inspect progress and source errors.
- **Bulk setup** — With the monitor stopped, run `npm run discover -- --target 500`, then `npm run discover` to continue to 1,000. A single pass can also start with the second command. Each successful check persists immediately. After an interruption, rerun the same command. The target applies to the entire verified pool, including prior passes.
- **Inspect** — Run `npm run status` or `npm run boards -- list`. The bulk command writes **.radar/discovery.json**. Selection happens on the next monitoring scan. A board can be verified but still waiting for its first full scan.
- **Manage** — Run `npm run boards -- disable ashby:example` using an actual board ID. Use `enable` to restore it. Configured boards and manual registrations have priority and do not count toward either discovery milestone.
- **Reproduce** — Run `npm test` offline, or `npm run validate:discovery -- --audit` for a clean live check with Firecrawl disabled. This uses temporary in-memory databases, writes **.radar/discovery-check.json** and prints public board evidence. It sends no alerts. A live run can take several minutes and makes requests to hundreds of public boards.

The bulk command returns a failing exit code when it runs out of eligible leads or exhausts its attempt budget before meeting the goal. Check source errors and retry times before repeating it. A single command tries at most three times the requested number of employers.

## Sources and attribution

| Source | How it contributes |
| --- | --- |
| [Simplify and Pitt CSC](https://github.com/SimplifyJobs/Summer2027-Internships) | Find current advertisers from public application links. Preserve former advertisers even when their openings close. |
| [2026 archive snapshot](https://github.com/SimplifyJobs/Summer2027-Internships/tree/3c16fd5d8ff8fe54a073bccfdb1990fa01e8154b) | Recover prior hiring platforms without presenting archived openings as current. |
| [SpeedyApply](https://github.com/speedyapply/2027-SWE-College-Jobs) | Extract employer names and supported application links from its US internship table. |
| [Dougal Paw ATS job boards](https://github.com/dougal-paw/ats-job-boards) | Filter and normalize public company and board identifiers, join them to other sources and recheck each selected employer. Adapted under [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/). |
| [YC OSS](https://github.com/yc-oss/api) | Match the hiring-startup directory against observed boards by normalized name. Do not guess a board URL from an unmatched name. |
| Virginia technology employers | Prioritize Virginia locations in listings and directory matches. Also read the public hiring links in `discovery.virginia`. A Virginia signal need not mean headquarters in Virginia. |
| Employer websites | Optionally extract ATS links and embedded widgets from explicitly approved HTTPS career pages. |
| [Firecrawl](https://docs.firecrawl.dev/features/search) | Optional searches use the existing API key setting. Disabled by default. When enabled, each query slot runs at most once a day and may consume credits. |

Several sources may identify the same board. Their counts overlap. A search result, directory row or archived listing alone can never trigger an alert.

## What verification means

1. Recognize Greenhouse, Lever, Ashby, Workday, Oracle Cloud, iCIMS or SmartRecruiters from a supported link. Reject mismatched provider or slug fields in directory data. The adapter constructs its own endpoint.
2. Merge leads by board ID and retain the source tags. Exclude disabled, blocked, manually managed and configured employers. Compare normalized employer names, slugs and Workday or Oracle tenants across boards. This is a practical identity check. Subsidiaries, renamed employers, ambiguous slugs and unrelated companies with the same name can still cause errors.
3. Use the Phase 2 adapter to enumerate the board, preferring a student posting where available. Require a title, identifier, at least 80 characters of description and an HTTPS application or posting link. Check for a conflicting board identity. Validation is bounded to 12 requests per board and 24 MiB per response. Large boards can remain unverified.
4. Save successful evidence and registration in a single SQLite transaction. A job posted for experienced applicants can verify an employer. The student-board count is separate. Verification does not submit an application, test a final application form or guarantee a US internship.
5. Run a full scan for selected boards. Only student postings enter the catalog. One shared inventory serves every profile. The first sweep establishes a quiet baseline. The validation sample never replaces a full board snapshot.
6. Defer failed leads with increasing delays and honor longer provider cooldowns. Retain prior evidence and the last successful inventory through temporary outages. The next eligible retry can restore verification.

The `prospects` table stores candidates, provenance, rank, timestamps, cooldowns and sample evidence. `discovery_sources` holds refresh deadlines and errors. The existing `companies`, `inventory`, `catalog` and `matches` tables continue to drive monitoring and alerts. Stop the monitor and back up your database before upgrading an existing installation.

## Configuration

| Setting | Default | Behavior |
| --- | ---: | --- |
| `discovery.enabled` | true | Set false for only configured and manual employer boards plus the public internship feed. |
| `discovery.target` | 1,000 | Maximum automatically selected employers. The verified pool can grow larger when higher-priority employers arrive. |
| `discovery.batch` | 8 | Maximum lead checks in each monitoring cycle. |
| `discovery.refreshHours` | 24 | Refresh directories daily. The current feed also supplies leads as it refreshes. The pinned archive refreshes every 30 days. |
| `discovery.recheckDays` | 14 | Expire old evidence and require a new live check. |
| `discoveredMinutes` | 30 | Default interval for verified boards. Monitoring shares each batch of up to 60 boards across priority tiers. A forced one-time scan can poll the whole list. |

Add a pair such as `["Example", "https://careers.example.com/jobs"]` to `discovery.careerPages` and the matching hostname to `customHosts` to read a branded career page. Use a supported provider link directly in `discovery.virginia` for a Virginia employer. Only public links are followed. The crawler does not run JavaScript from career pages. Older configurations without a `discovery` section retain their Phase 2 feed and search limits.

## Evidence

The [first live validation](https://github.com/ShamirGelal/JobScraper/actions/runs/51871793348) found 10,479 candidate boards, checked 1,265 and verified 1,000 additional employers. It crossed 500 and 1,000 in the same run. Of those verified employers, 522 had a student posting in the sample. All six default sources returned leads. No iCIMS employer was counted.

The [integrated check](https://github.com/ShamirGelal/JobScraper/actions/runs/51872718920/job/160373577252) on [1e00ab6](https://github.com/ShamirGelal/JobScraper/commit/1e00ab680a702a2c206c25c392c54f5c4db7cbaa) repeated the test from an empty database. Of 1,270 boards attempted, 1,000 distinct employers passed, including 519 with a student posting in the sample. They included 54 with Virginia signals and 72 matched to the startup directory. The check counted 334 Ashby, 330 Lever, 321 Greenhouse, six SmartRecruiters, five Oracle Cloud and four Workday employers.

All 12 boards selected for a separate full monitoring check responded. The first sweep saved 112 student roles and 59 descriptions, with 53 descriptions still outstanding and zero alerts queued. This tests selection and the initial scan. It does not measure sustained polling of 1,000 boards, final application acceptance or delivery to a Windows desktop.

An ordinary push to **phase-3-discovery** runs the offline tests. Adding `[discovery]` to the commit message also requests the full validation on a public repository. The workflow uploads only the public discovery report for 14 days. Phase 2's seven-day measurement is independent of this check.
