# NJS Global Discovery (free-data mode)

NJS Global Discovery searches these sources without adding paid maps/search credentials:

- **NJS Community** — registered businesses stored in the NJS database.
- **OpenStreetMap** — publicly contributed business and point-of-interest data queried through community Overpass instances.
- **Wikidata** — a supplementary public knowledge base.
- **Overture Maps Places** — a global monthly public places dataset packaged into country-specific Cloudflare static assets.

No Google Maps API key, paid search subscription, R2 bucket, or new paid storage service is required.

## Global Overture country shards

The builder uses Overture's GeoParquet bounding-box columns to filter each country spatially **before** reading its records. This replaces the previous worldwide window-function query, which forced DuckDB to rank the entire global Places dataset and caused multi-hour runs.

The initial rollout is global in reach but bounded to 28 configured countries across Africa, North America, Europe, the Middle East, Asia-Pacific, and South America. The supported country set is declared in `scripts/build_overture_nigeria.py`; adding a country means adding its west/south/east/north bounding box. This is an expanding worldwide rollout, not a claim that every country is indexed on day one.

The builder writes:

- `public/data/overture-index.json` — compact manifest listing available country codes, record counts, and shard paths.
- `public/data/overture/<CC>.json` — one JSON shard per indexed country.
- `public/data/overture-ng.json` — Nigeria compatibility copy retained for older clients and deployment checks.

Lead Discovery reads the manifest, detects the country named in the Location field, and downloads only that country's shard. Include the country in Location, for example `Asaba, Nigeria`, `Tokyo, Japan`, or `Berlin, Germany`. City-only locations are ambiguous and should include a country.

Each shard is kept below a 24 MiB safety cap. Nigeria retains its previous 70,000-record maximum; other countries are capped at 1,500 records each. The query uses a bounded `LIMIT` and sorts the selected records by Overture confidence locally, avoiding a global ranking operation. The index is a discovery sample, not a promise that every business in a country is included.


## Source quality and limitations

External results are labelled with their actual source. They are not NJS members, are not NJS-verified, and are not automatically saved into the NJS business directory.

Overture Places is not a perfect business directory. Records can be duplicated, incomplete, or outdated; confidence is a ranking signal, not a guarantee of accuracy. Overture may contain records that overlap with other map sources. Users should independently verify business details before relying on them.

Wikidata is a knowledge base, not a comprehensive business directory. It may return few results for local or small businesses, and descriptions or business status may be incomplete or outdated.

OpenStreetMap coverage depends on community mapping and administrative boundary data. It is not a comprehensive business directory either.

## Attribution and licensing

- OpenStreetMap: display **© OpenStreetMap contributors** and link to https://www.openstreetmap.org/copyright. Data is available under the Open Database License (ODbL).
- Wikidata: link results to their Wikidata entity pages and provide attribution to Wikidata. Structured data is generally available under CC0; see https://www.wikidata.org/wiki/Wikidata:Licensing.
- Overture Maps: identify the source as **Overture Maps** and link to https://docs.overturemaps.org/. Review upstream licensing and attribution guidance at https://docs.overturemaps.org/getting-data/.

## Public service usage

OpenStreetMap Overpass and Wikidata are shared public services, not unlimited production APIs. Keep request volumes modest, avoid polling, set request timeouts, handle HTTP 429 and provider errors gracefully, and do not retry continuously. The application should continue returning results from healthy sources when another source fails.

## API

Authenticated endpoint: `POST /api/leads/generate`

Example request:

```json
{
  "query": "computer repair shops",
  "industry": "IT services",
  "location": "Asaba, Delta, Nigeria",
  "source": "all"
}
```

Supported `source` values: `all`, `njs`, `openstreetmap`, `wikidata`, and `overture`. The Worker searches NJS Community, OpenStreetMap, and Wikidata; the browser adds Overture results from the country shard selected by the Location field. For backward compatibility, older `web` and `google_maps` source values are mapped to OpenStreetMap.

## Refresh and deployment

The workflow `.github/workflows/overture-nigeria-refresh.yml` runs monthly or manually. It builds country shards in a separate job and uploads them as a short-lived workflow artifact. A second job downloads the artifact, validates the app, and deploys under the production concurrency lock. The extraction job therefore no longer holds up ordinary production deployments while it processes the remote data.

The workflow uses existing GitHub Actions secrets: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`. It does not create or use R2. Cloudflare documents that static asset storage has no additional storage charge and static-asset requests are free; Worker API requests remain subject to the account's existing plan limits. No plan upgrade is part of this integration.
