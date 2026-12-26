# Rank internships against a résumé

Use **Best résumé fit** to find postings with the strongest evidence from your background. Expand a score to see which terms matched and what the scorer missed. Check **Description signals** first if you have many feed entries with only a title. A low score can mean a sparse listing, and a high score can still have an eligibility warning.

## Set up the default profile

Run these commands from the project folder. The first command accepts UTF-8 text, Markdown or simple LaTeX up to 256 KiB.

```powershell
npm run resume:import -- "C:\path\resume.tex"
notepad .radar\resume.json
```

Use headings on their own lines such as Education, Experience, Projects, Technical Skills and Career Interests. The importer recognizes common variants, Markdown headings and LaTeX section commands. It skips the contact header, reads text without running any TeX and saves only terms in the scorer's vocabulary. Check every section, especially interests. It cannot parse complex layouts or images. For a PDF, copy the relevant text to a text file first.

You can instead create `.radar/resume.json` by hand. Use strings for skills and phrases or short bullets for other evidence. This example is fictional.

```json
{
  "skills": ["C++", "Python", "Linux", "Git"],
  "experience": ["Built a Python dashboard and REST API for test engineers"],
  "projects": ["Wrote firmware in C++ for an STM32 sensor over SPI"],
  "education": ["BS in computer engineering", "Circuits", "Digital logic"],
  "interests": ["Embedded systems", "Firmware", "Robotics"]
}
```

Each field takes an array. Omitted or empty sections earn no points. At least one recognized term is needed. Keep graduation dates and eligibility preferences in [profile.json](PHASE5.md). Importing again requires `--replace`, which replaces manual edits but keeps the previous interests when the source has none.

Restart Radar after editing the file. Without a résumé, the monitor continues normally and hides the score controls. Invalid data produces a warning and skips ranking. Remove the file and regenerate the dashboard to turn the feature off.

## Use saved jobs

- `npm run resume` ranks saved matches with current eligibility settings and shows the best 20.
- `npm run resume -- "Hardware Intern"` narrows the report by title, company or URL.
- `npm run resume -- --dashboard` also refreshes **.radar/matches.html**. Stop the watcher first. A text filter only affects terminal output. The page includes all matches.

These commands never poll boards or send alerts. The offline report rolls back temporary eligibility changes, preserving pending alerts and history. The next normal scan applies current eligibility settings. A saved job may have closed since its last successful check.

## Read a score

| Component | Weight | Evidence |
| --- | ---: | --- |
| Technical skills | 35% | Tools, languages and technical subjects in any section except interests |
| Relevant experience | 25% | Work evidence for technical terms and role domains in the title |
| Project relevance | 20% | Project evidence for the same set of terms |
| Academic background | 10% | Fields, degree levels and coursework in education |
| Career interests | 10% | Title domains or, when absent, domains in the description |

The scorer normalizes common aliases and counts each term once. A specific skill can support a broader one. For example, SQLite counts toward databases. The reverse does not apply. Technical skills need at least two distinct targets for full credit. Experience and projects need three. For these three components, when there are more than three targets, the score averages the fraction covered and the fraction of three matches achieved, capped at three. This gives credit when a posting lists multiple alternative stacks.

Without a recognized technical term in the description, **Limited evidence** caps each of the first three components at 50, so the total cannot exceed 60. Each component is rounded to an integer, then the weighted sum is rounded to 0–100. An absent category earns zero and its weight stays fixed. The score measures text overlap. It cannot estimate an offer probability, determine proficiency, or reliably separate optional skills, boilerplate and mandatory qualifications. Use the employer listing to check gaps.

## Privacy and timing

The monitor delivers alerts before ranking the full dashboard. No language model, account, API key or extra package is needed. Local scores use the latest saved title, description and degree tags. A session cache is scoped to one résumé. Changed posting evidence triggers rescoring. The shared catalog, alert thresholds and opening history are independent of résumé fit.

The HTML includes recognized terms and scores, which may reveal skills. It omits the original résumé and job descriptions. Git ignores `.radar/`, but OneDrive or another sync service may copy that folder. Keep the HTML and JSON private. To score a separate profile programmatically, pass its own `createRanker(resume)` as `store.listings(profileName,{rank})`.

## Reproduce the ranking comparison

Run `npm test`, `npm run benchmark` and `npm run evaluate:resume`. The evaluation uses three fictional profiles and 18 postings. Each profile has four direct fits, four adjacent roles and ten unrelated jobs. Precision@3 counts direct fits in the first three results. nDCG@5 gives more credit for highly relevant jobs near the top. Both metrics average over ties and then profiles.

| Method | Precision@3 | nDCG@5 |
| --- | ---: | ---: |
| Weighted résumé | 1.000 | 0.996 |
| Keyword coverage | 1.000 | 1.000 |
| TF-IDF cosine | 0.889 | 0.948 |
| MiniLM-L6-v2 cosine | 1.000 | 1.000 |

The synthetic sample is small, subjective and easy for several methods. It cannot establish an accuracy rate or a meaningful gain from a neural model. The weighted method preserves the five evidence categories and runs locally with Node alone. The optional embedding comparison uses Python with PyTorch, Transformers and a locally cached `sentence-transformers/all-MiniLM-L6-v2` model in safetensors format. It reads only the fictional fixture and runs offline.

```powershell
python scripts/resume-minilm.py | node scripts/resume-evaluation.js --embeddings -
```

If the model is stored outside the default cache, pass its local folder as the Python script's first argument. The comparison uses attention-mask mean pooling, normalized embeddings, a 256-token limit and cosine similarity. It never runs in the monitor.
