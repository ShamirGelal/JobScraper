# Phase 2 ingestion

The [seven-day evaluation](https://github.com/ShamirGelal/JobScraper/actions/runs/51432760409) is still running. The [short integration run](https://github.com/ShamirGelal/JobScraper/actions/runs/51625639931) checks the revised code independently. No test sends desktop alerts, submits applications or uses Firecrawl credits.

## Acceptance checklist

- [x] Separate each hiring platform into an adapter under **src/providers/**. Expose a shared interface for board enumeration and detail requests.
- [x] Normalize stable IDs, title, employer, locations, application link, employment type, pay, remote status and available dates. Keep unknowns empty.
- [x] Store the full available description in SQLite. Mark missing descriptions for review and retry eligible requests within the per-board budget.
- [x] Collect student roles before applying preferences. Keep one shared catalog and separate profile matches and pending alerts.
- [x] Persist company registration, intervals, enablement, last successful check and failures. Preserve Phase 1 records and undelivered alerts during migration.
- [x] Check pagination, refuse incomplete snapshots and respect rate limits. Keep the previous inventory during failures.
- [x] Exercise each platform with offline tests plus live checks of the shared database and initial alert queue.
- [x] Validate at least 50 distinct employers with real postings, descriptions and HTTPS application links.
- [x] Confirm direct listings and details on Greenhouse, Lever, Ashby, Workday, Oracle Cloud and SmartRecruiters.
- [x] Verify full description extraction from approved custom career sites.
- [ ] Verify iCIMS with a live employer posting, description and public application link.
- [ ] Collect seven actual days of measurements and verify the final report.

## Evidence for December 24, 2026

The [latest live run](https://github.com/ShamirGelal/JobScraper/actions/runs/51625639931/job/159572085614) on [c2ba7ba](https://github.com/ShamirGelal/JobScraper/commit/c2ba7baa5ffd255d2ad82b62c64af101832cdd30) passed all 50 offline tests. It passed the employer threshold, custom-site check and catalog check. The final all-platform check failed because iCIMS had no successful direct posting.

| Platform | Boards verified | Configured | Other results |
| --- | ---: | ---: | --- |
| Greenhouse | 30 | 30 | |
| Lever | 8 | 10 | Two timeouts |
| Ashby | 20 | 20 | |
| Workday | 3 | 11 | Eight rate limits |
| Oracle Cloud | 6 | 7 | One redirect |
| iCIMS | 0 | 11 | Eight DNS failures and three connection timeouts |
| SmartRecruiters | 7 | 7 | |
| **Total** | **74** | **96** | **64 of the 74 supplied a student posting in the sample** |

The initial catalog scan reached 67 of 68 selected employers. It saved 867 student roles with 546 descriptions on the first sweep and queued zero alerts. The other 321 descriptions were missing at that point. Subsequent scans can fill missing details within their request budget.

The custom-site check extracted descriptions from 15 of 23 sites. Three sites refused access, two redirected outside the allowed flow and three had no recognizable description. The feed included 1,657 Workday links and 254 iCIMS links. These are leads. Their presence does not establish that an application is open.

### Earlier checks

The [first check](https://github.com/ShamirGelal/JobScraper/actions/runs/51623340118/job/159564368985) reached 73 employers and extracted descriptions on 15 of 23 custom sites. The initial scan reached all 68 selected boards without generating a backlog alert. The overall check failed because Workday and iCIMS were unavailable.

The [Workday and iCIMS check](https://github.com/ShamirGelal/JobScraper/actions/runs/51624211317/job/159567307979) then verified student roles directly from RLI, Brevan Howard and Magna on shared Workday recruiting sites. Requests to other Workday boards received HTTP 429. The app honors cooldowns and uses the public feed for additional leads. Feed entries never count as direct evidence.

Standard iCIMS boards failed DNS resolution. [Branded portal checks](https://github.com/ShamirGelal/JobScraper/actions/runs/51624724103/job/159569052363) also failed to return a usable posting. The [iCIMS status page](https://icimsstatuspage.statuspage.io/) reported a platform incident. Its December 23 update estimated that customer access would resume no earlier than December 29. While it is unavailable, the dashboard flags affected leads and the monitor preserves previously collected jobs. Recheck the live adapter after service returns. Fixtures alone cannot establish that the platform is working.

## What the checks measure

Run from the repository root with Node.js 24 or newer.

| Command | Evidence |
| --- | --- |
| `npm test` | Offline fixtures for ingestion, eligibility, migration, deduplication, retries, alert delivery and report acceptance |
| `npm run validate:live` | Read each configured employer directly. Require at least 50 distinct successes and at least one from every configured platform. Write local diagnostics to **live-summary.json**. |
| `npm run validate:recovery` | Count supported feed links separately. Require Workday and iCIMS links plus at least one description of 150 characters or more from an approved custom site. |
| `npm run evaluate:report` | Read the downloaded segment files from the current directory. Produce **soak-report.json** and fail if the evidence is incomplete. |

On a push to **phase-2-ingestion**, the `[validate]` marker requests all short checks. The workflow selects successful boards with at most 600 results for the catalog check. This subset keeps polling bounded. A separate step checks coverage across every platform, even when the subset passes. Offline tests run on ordinary pushes.

## Seven-day evidence

The [original run](https://github.com/ShamirGelal/JobScraper/actions/runs/51432760409) is pinned to [31df0f0](https://github.com/ShamirGelal/JobScraper/commit/31df0f0fe17936a8ea40c3473bbf93b54eeb3e6e). It screened 90 employers, verified 73 and selected 68 for monitoring. Its initial scan reached 67 employers, saved 918 student postings and queued no backlog alerts. This run covers Greenhouse, Lever, Ashby, Oracle Cloud and SmartRecruiters. It cannot establish weeklong reliability for later changes, Workday, iCIMS or custom sites.

The final evaluation requires all 42 four-hour segments from the same run and revision, at least 168 hours between qualifying observations, at least 50 employers in 98% of the expected five-minute checks and no gap over 15 minutes between qualifying rounds. Each segment starts with a quiet baseline. Jobs published across a segment boundary may be missed in the new-posting and alert counts.

Use the final **SOAK_SUMMARY** and the evaluation artifact. A successful segment alone does not certify coverage. Publication latency requires a precise eligible timestamp. A null measurement means no qualifying sample. The Linux alert receiver checks and acknowledges payloads without measuring Windows desktop delivery.

To close the phase, record the run ID, revision, measured duration, qualified rounds, longest gap, provider coverage, failed checks, description coverage, observed latency sample size, alert counts and duplicate rate. Evaluate the provider check and the seven-day report independently.
