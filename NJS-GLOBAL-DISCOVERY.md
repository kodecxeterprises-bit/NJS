# NJS Global Discovery (free-data mode)

NJS Global Discovery can search three sources without paid API credentials:

- **NJS Community** — completed business profiles stored in the NJS database.
- **OpenStreetMap** — publicly contributed business and point-of-interest data queried live through community Overpass API instances.
- **Wikidata** — a supplementary, independent public knowledge base searched through its entity-search API.

No Google Maps API key, paid search subscription, or new API credential is required.

## Source quality and limitations

External results are labelled with their actual source. They are not NJS members, are not NJS-verified, and are not automatically saved into the NJS business directory.

Wikidata is a knowledge base, not a comprehensive business directory. It may return few results for local or small businesses, and descriptions or business status may be incomplete or outdated. NJS filters out obvious non-business entities where possible; users should independently verify each result before relying on it. Wikidata entries link to their entity pages.

OpenStreetMap coverage depends on community mapping and administrative boundary data. It is not a comprehensive business directory either.

## Attribution and licensing

- OpenStreetMap: display **© OpenStreetMap contributors** and link to https://www.openstreetmap.org/copyright. Data is available under the Open Database License (ODbL).
- Wikidata: link results to their Wikidata entity pages and provide attribution to Wikidata. Structured data is generally available under CC0; see https://www.wikidata.org/wiki/Wikidata:Licensing.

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

Supported `source` values: `all`, `njs`, `openstreetmap`, and `wikidata`. The `all` scope searches all three sources. For backward compatibility, older `web` and `google_maps` source values are mapped to OpenStreetMap.

The response includes `leads`, `total`, `sourceScope`, per-provider status/counts, non-fatal `warnings`, and applicable source attribution.
