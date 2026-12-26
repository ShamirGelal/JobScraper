# Continuous monitoring and duplicate detection

Run `npm start` on an awake Windows PC with Node.js 24 or newer. Stop an older watcher and back up its closed `.radar/radar.sqlite` before upgrading. The first run adds history tables and preserves known jobs and pending alerts. It cannot reconstruct events from before the upgrade.

## Choose how often to check each board

Run `npm run boards -- list` to see each board ID, selection state, effective priority, interval and last successful check. These settings affect polling speed. The dashboard sorts by newest posting first regardless of polling priority.

| Tier | Default | Settings in config.json |
| --- | ---: | --- |
| High | 2 min | `priorityMinutes` and `priorityBoards` |
| Normal | 10 min | `boardMinutes` for the remaining configured boards |
| Low | 30 min | `discoveredMinutes` for discovered boards and `lowPriorityBoards` |

The default high tier contains Appian, Two Six Technologies, The Nuclear Company, BTI360, Anduril, Palantir, Shield AI and Skydio. To override an employer locally, use its ID from the list.

```powershell
npm run boards -- priority greenhouse:cloudflare high
npm run boards -- priority greenhouse:cloudflare auto
```

The second command removes the override. A manually specified interval takes precedence over the configuration when there is no local priority override. A priority assignment cannot enable a disabled or blocked board.

The watcher checks due high-priority boards before starting background work. Under load, a mixed batch reserves up to 30 high, 20 normal and 10 low slots, then shares unused capacity. The oldest deadlines in a tier come first. Overdue work resumes without an extra sleep. Healthy sources become due after their interval from the last completed check. A failed check backs off and honors Retry-After even during `npm run scan`. The one-time scan otherwise forces all selected boards.

Discovery refreshes directories daily. The internship feed also contributes leads every 30 minutes. The pinned historical snapshot refreshes every 30 days. See [employer discovery](PHASE3.md) for verification rules.

## Read the change history

Open **Recent changes to matches** on the dashboard for the last 50 changes to the default profile. Run `npm run history` for up to 100 rows, or `npm run history -- --baseline` to include the initial inventory. Times record detection. Employer publication dates, when known, are separate.

| Observation | What happens |
| --- | --- |
| First successful snapshot | Existing jobs are saved quietly. A later board can alert on a verifiable publication after monitoring began. |
| New posting | A matching opening queues one alert. |
| Previously seen | The last observation advances without adding another event or alert. |
| Modified posting | History identifies changed fields, including the description. The monitor reapplies matching rules without a second opening alert. |
| One absence | The posting is marked as possibly closed. Pending delivery waits. |
| Two complete absences | The posting closes and leaves active results. A failed check cannot advance the absence count. |
| Reopened | A return after confirmed closure starts a new opening and can alert again. |

Stable provider IDs and normalized URLs join duplicate feed and board entries. Different requisition IDs can represent identical text and still be separate jobs. An employer can change a description without updating a revision timestamp. Where details need a separate request, they can remain cached for a day, and refreshes are subject to the request budget. A missed request preserves the last available description.

For programmatic access, `store.events({profile:'default', excludeBaseline:true, limit:50})` returns recent transitions in reverse insertion order. Omit the profile to query the whole catalog. Filter by `id` or `since` in Unix milliseconds. Active records expose `change` for the latest observation, `lastEvent`, `changedAt` and `changed` for the latest transition. A history entry contains field names, title, employer and URL. It does not archive copies of the old description.

## Reproduce the checks

The [first Phase 4 validation](https://github.com/ShamirGelal/JobScraper/actions/runs/51873088312) completed 2,638 simulated board checks with 38 expected alerts and zero duplicates. In the separate live check, all eight employers responded on both polls, 124.5 seconds apart. The same 163 student postings appeared twice. Neither poll generated an alert. No live opening arrived during this sample, so the simulation provides the evidence for opening and reopening delivery.

- `npm test` runs offline regression tests including migrations, polling boundaries, detail retries, stale feeds, closures and restarts.
- `npm run benchmark` drives the scanner through a synthetic 30-minute timeline on 1,000 boards. It checks exact request sets, one rate limit, matching, edits, repeated IDs, closures, reopenings and delivery counts. Elapsed times depend on the machine and exclude network latency.
- `npm run validate:monitor` uses a temporary in-memory database and real public boards. It waits for the next regular two-minute deadline. At least three employers must respond successfully on both passes, with a described student posting, a repeated posting and no duplicate alerts. It never sends desktop notifications or uses Firecrawl.

GitHub Actions runs the tests and benchmark on pushes to `phase-4` and `main`. Request the live check on the public repository with a manual workflow run or a `[live]` commit on `phase-4`. These short checks cannot establish long-term uptime, typical publication latency or delivery time on a Windows desktop. Windows can suppress notifications. A crash between delivery and acknowledgment can cause a repeat.
