# Eligibility filtering

Radar filters the shared student catalog separately for each undergraduate profile. Filtering runs locally and needs no account, external model or additional network requests.

## Set up a profile

The default search covers U.S. roles in all terms. The example configuration uses first-year standing, graduation in May 2029 and a preference for Summer 2027. To customize it, create `.radar/profile.json` beside the local database. Use your own details in place of this fictional example.

```json
{
  "graduation": "2029-05",
  "classYear": 1,
  "schoolAliases": ["Example University", "EXU"],
  "majorAliases": ["Computer Engineering", "Electrical Engineering", "ECE"],
  "priorInternships": ["Software Engineering"]
}
```

All five fields are optional. Graduation uses YYYY-MM. Update classYear as your standing changes. Give each internship one entry describing its field. An empty internship list means zero, while omitting the field leaves experience unknown. Supply common names for the same school and major. Include only fields of study that describe your degree.

The CLI loads these values over config.json. Named profiles inherit those defaults and may override individual fields in config.json. Keep real applicant information out of tracked files. Git ignores .radar, but a folder sync service can still copy it. The dashboard uses the default profile and shows short rule explanations. The HTML omits the profile and full descriptions.

Restart the monitor after changing settings. The next scan will recheck saved jobs before alert delivery, even when no board is due. A newly compatible old job appears quietly. An incompatible job loses its pending alert. The shared catalog, source polling schedule and prior history remain intact.

## Read the results

| Decision | Example for the profile above | Effect |
| --- | --- | --- |
| No conflicts found | Open to freshmen and sophomores, graduating between December 2028 and May 2029 | Show and allow an opening alert |
| Needs review | Junior preferred, rising sophomore, clearance required, unknown location or missing requirements | Show the checks to make and allow an opening alert |
| Excluded | Graduation in 2028, graduate students only, or a different university explicitly required | Suppress the match and alert for this profile |
| Outside target roles | Marketing internship | Keep in the catalog and omit from the eligibility report |

Use **All eligibility** alongside the field, term, region and text filters. The first-year badge indicates relevant wording. It does not guarantee admission. The alert shows one reason or warning. Open the dashboard for more detail.

Run `npm run eligibility` to re-evaluate saved target roles with current settings. Add a case-insensitive company, title or URL substring, for example `npm run eligibility -- "Hardware Intern"`. This command uses the local catalog without polling employers, sending alerts or changing saved decisions. Counts can differ from the last scan if settings or dates changed.

For programmatic use, `assess(job, profile, now)` in src/match.js returns a status (compatible, review, excluded or outside) and reasons. The existing `match` function returns the fit or null. Saved fits include eligibility, positive reasons and review flags. External source warnings can appear alongside the eligibility decision.

## Interpretation and limits

- The date parser uses month precision. A bare year includes all months. A season in the applicant's graduation year needs review. Conflicting graduation statements and incomplete ranges also need review. The posting's internship season is a separate field.
- Current standing and coursework completed at application time can rule out a role. Future standing and ambiguous timing require review. Radar does not infer a future class year, citizenship, work authorization, clearance, GPA or the duration of an internship.
- The rules recognize common English wording. They can miss unusual restrictions, qualifications embedded in images, unfamiliar school aliases, or alternatives spread across paragraphs. A clearly stated restriction can arrive after an initial feed alert. Check the employer page before applying.
- `npm test` covers boundary dates, exceptions, profile overrides, alert suppression, and the historical sample in test/reviewed.json. The sample has 42 postings and mostly tests titles, degree tags and locations. It cannot estimate accuracy on full descriptions. `npm run benchmark` checks alert behavior on 1,000 simulated boards.
