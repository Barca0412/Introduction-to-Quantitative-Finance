# The atlas's research map: weekly update

The research map (/atlas/, figure 3) is rebuilt in full with each new atlas version. In
between, new papers are added once a week without moving the papers already on it, so the
map a reader saw last week stays recognisable. Run from the repository root:

1. Copy the live radar data (the local copy is only as new as the last site build):
   download `https://quant.hfthnu.com/arxiv-data/manifest.json` and the paper files it lists
   into `data/atlas/.cache/radar-live/`. Copy the live computer-conference list the same way:
   `https://quant.hfthnu.com/library-data/cs-conferences.json` to
   `data/atlas/.cache/cs-conferences.json` (its AI papers get pages too; its workshop papers get
   a page that says so, and stay off the map and the lineage figure).
2. Gather the papers and ask OpenAlex for their abstracts and references (only new ones are
   fetched; the rest come from `data/atlas/.cache/`):

       uv run --no-project -p 3.11 --with pyarrow python -I scripts/atlas/corpus.py \
         --venue-library ../iqf-agent-hosted/data/venue_library \
         --conferences ../iqf-agent-hosted/data/conferences/site.json \
         --radar-data data/atlas/.cache/radar-live --extra data/atlas/.cache/extra.json \
         --cs-conferences data/atlas/.cache/cs-conferences.json

3. `node scripts/site/atlas_map.mjs --add` lists the papers with no label yet in
   `data/atlas/.cache/unlabelled.jsonl`.
4. Label them (`scripts/atlas/labels.py export DIR`, a language model applies
   `scripts/atlas/label_rules.md` to `DIR/batch.jsonl` and writes `DIR/out.jsonl`,
   then `scripts/atlas/labels.py import DIR`). Keep `DIR` outside the repository.
5. Summaries for the site's own paper pages (papers not on the radar):
   `scripts/atlas/labels.py export-summaries DIR2`, a language model applies
   `scripts/atlas/summary_rules.md` to each `DIR2/batch-K.jsonl` and writes `DIR2/out-K.jsonl`,
   then `scripts/atlas/labels.py import-summaries DIR2` (adds to `data/papers/notes.json`).
6. `node scripts/site/paper_library.mjs` writes `data/papers/papers.json`: one page per paper
   not on the radar (/paper/<slug>/), slugs kept from before, with similar papers.
7. `node scripts/site/atlas_map.mjs --add` again: it places the new papers next to the papers
   most like them, and marks them `nw: 1` so the page can show "latest additions".
8. The lineage figure's representative papers (/atlas/, figure 1, the small squares):
   `node scripts/site/atlas_flow.mjs` recomputes the list against the thresholds in
   `RULES` (stated on the page under 收录标准) and lists the papers that still need a route in
   `data/atlas/.cache/flow_todo.json`. Label them: `scripts/atlas/labels.py export-lanes DIR3`,
   a language model applies `scripts/atlas/lane_rules.md` to each `DIR3/batch-K.jsonl` and
   writes `DIR3/out-K.jsonl` (each line repeats its number and title), then
   `scripts/atlas/labels.py import-lanes DIR3` (adds to `data/atlas/.cache/lanes.json`). Run
   `atlas_flow.mjs` again; it writes `data/atlas/flow_papers.json`. Check the papers that
   qualify only as recent new tasks, datasets or benchmarks; put the editors' corrections in
   `data/atlas/flow_overrides.json`. `--review` also writes how each landmark work fares
   against the landmark thresholds to `data/atlas/.cache/milestone_review.json`. An entry kept
   on the editors' judgement (first, adoption, industry practice, representative of a niche)
   records it in `basis` with the reason in `basis_note`; such entries count as meeting the rules.
9. `npm run test:site`, then commit `data/atlas/map.json`, `data/atlas/flow_papers.json`,
   `data/papers/papers.json` and `data/papers/notes.json`.

With each new atlas version (about twice a year), run `node scripts/site/atlas_map.mjs`
without `--add` to lay out the whole map again, and rename the areas in
`data/atlas/map_regions.yaml` from `data/atlas/.cache/regions.md`.
