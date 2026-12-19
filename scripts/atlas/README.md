# The atlas's research map: weekly update

The research map (/atlas/, figure 3) is rebuilt in full with each new atlas version. In
between, new papers are added once a week without moving the papers already on it, so the
map a reader saw last week stays recognisable. Run from the repository root:

1. Copy the live radar data (the local copy is only as new as the last site build):
   download `https://quant.hfthnu.com/arxiv-data/manifest.json` and the paper files it lists
   into `data/atlas/.cache/radar-live/`.
2. Gather the papers and ask OpenAlex for their abstracts and references (only new ones are
   fetched; the rest come from `data/atlas/.cache/`):

       uv run --no-project -p 3.11 --with pyarrow python -I scripts/atlas/corpus.py \
         --venue-library ../iqf-agent-hosted/data/venue_library \
         --conferences ../iqf-agent-hosted/data/conferences/site.json \
         --radar-data data/atlas/.cache/radar-live --extra data/atlas/.cache/extra.json

3. `node scripts/site/atlas_map.mjs --add` lists the papers with no label yet in
   `data/atlas/.cache/unlabelled.jsonl`.
4. Label them (`scripts/atlas/labels.py export DIR`, a language model applies
   `scripts/atlas/label_rules.md` to `DIR/batch.jsonl` and writes `DIR/out.jsonl`,
   then `scripts/atlas/labels.py import DIR`). Keep `DIR` outside the repository.
5. `node scripts/site/atlas_map.mjs --add` again: it places the new papers next to the papers
   most like them, and marks them `nw: 1` so the page can show "latest additions".
6. `npm run test:site`, then commit `data/atlas/map.json`.

With each new atlas version (about twice a year), run `node scripts/site/atlas_map.mjs`
without `--add` to lay out the whole map again, and rename the areas in
`data/atlas/map_regions.yaml` from `data/atlas/.cache/regions.md`.
