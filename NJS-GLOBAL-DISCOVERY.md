# NJS Global Discovery (free-data mode)

NJS Global Discovery can search three sources without paid API credentials:

- **NJS Community** — completed business profiles stored in the NJS database.
- **OpenStreetMap** — publicly contributed business and point-of-interest data queried live through community Overpass API instances.
- **Wikidata** — a supplementary public knowledge base searched through its entity-search API.
- **Overture Maps Places** — a monthly public places dataset. The first regional index covers Nigeria and is packaged as a Cloudflare static asset; it is not stored in R2 or another paid object-storage service.

No Google Maps API key, paid search subscription, or new API credential is required.

## Source quality and limitations

External results are labelled with their actual source. They are not NJS members, are not NJS-verified, and are not automatically saved into the NJS business directory.

Overture Places provides broad coverage but is not a perfect business directory. Its documentation warns of duplicates, junk records, and incomplete properties. NJS uses its confidence score for ranking, but that score is not a guarantee of accuracy. Overture may contain data from multiple upstream providers, and some records can overlap with OpenStreetMap; do not treat it as wholly independent of every other map source. Nigeria is the first supported region. The monthly refresh workflow downloads only the Nigeria bounding box and refuses to publish an index larger than 24 MiB.

Wikidata is a knowledge base, not a comprehensive business directory. It may return few results for local or small businesses, and descriptions or business status may be incomplete or outdated. NJS filters out obvious non-business entities where possible; users should independently verify each result before relying on it. Wikidata entries link to their entity pages.

OpenStreetMap coverage depends on community mapping and administrative boundary data. It is not a comprehensive business directory either.

## Attribution and licensing

- OpenStreetMap: display **© OpenStreetMap contributors** and link to https://www.openstreetmap.org/copyright. Data is available under the Open Database License (ODbL).
- Wikidata: link results to their Wikidata entity pages and provide attribution to Wikidata. Structured data is generally available under CC0; see https://www.wikidata.org/wiki/Wikidata:Licensing.
- Overture Maps: identify the source as **Overture Maps** and link to https://docs.overturemaps.org/. Review the upstream licensing and attribution guidance at https://docs.overturemaps.org/getting-data/ for the current release.

## Public service usage

OpenStreetMap Overpass and Wikidata are shared public services, not unlimited production APIs. Keep request volumes modest, avoid polling, set request timeouts, handle HTTP 429 and provider errors gracefully, and do not retry continuously. Provider availability and coverage are not guaranteed. The application should continue returning results from healthy sources when another source fails.

Wikidata's public API requires a meaningful User-Agent and applies rate limits. NJS makes a small number of narrowly scoped entity-search requests per discovery operation; do not turn this integration into bulk harvesting. See https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API and https://www.wikidata.org/wiki/Wikidata:Data_access.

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

Supported `source` values: `all`, `njs`, `openstreetmap`, `wikidata`, and `overture`. The `all` scope searches NJS Community, OpenStreetMap, and Wikidata through the Worker, then adds Overture Nigeria results in the browser when the requested location is in Nigeria. `overture` selects the Overture Nigeria index only. For backward compatibility, older `web` and `google_maps` source values are mapped to OpenStreetMap.

The response includes `leads`, `total`, `sourceScope`, per-provider status/counts, non-fatal `warnings`, and applicable source attribution.


## Overture Nigeria index refresh

The workflow `.github/workflows/overture-nigeria-refresh.yml` runs monthly or manually. It discovers the latest Overture release through STAC, extracts records whose country code is NG and whose bounding boxes fall inside Nigeria, creates `public/data/overture-ng.json`, validates the app, and deploys the refreshed static asset with Wrangler.

The workflow requires the existing GitHub Actions secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `VITE_SUPABASE_URL`, and `VITE_SUPABASE_ANON_KEY`. It does not create an R2 bucket or use R2. Static asset requests/storage have no additional Cloudflare charge under the documented Workers pricing; Worker API requests remain subject to the account's existing plan limits. No plan upgrade is part of this integration.
