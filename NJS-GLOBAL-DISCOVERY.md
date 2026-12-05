# NJS Global Discovery (free-data mode)

NJS Global Discovery can search:

- **NJS Community** — completed business profiles stored in the NJS database.
- **OpenStreetMap** — publicly contributed business and point-of-interest data queried live through the Overpass API.

No Google Maps API key, Tavily key, paid search subscription, or new API credential is required.

## OpenStreetMap data and attribution

External listings are labelled **OpenStreetMap** and link to the corresponding OpenStreetMap map/search page. They are not NJS members, are not NJS-verified, and are not automatically saved into the NJS business directory.

Display the attribution text returned by the endpoint: **© OpenStreetMap contributors**. OpenStreetMap data is available under the Open Database License (ODbL): https://www.openstreetmap.org/copyright

This integration queries the public Overpass API at https://overpass-api.de/api/interpreter. It is a shared community service, not an unlimited production API. Keep request volumes modest, avoid automated polling, handle HTTP 429/504 responses gracefully, and consider operating a dedicated Overpass instance or another compliant data source if NJS traffic grows substantially. No public service can guarantee uninterrupted availability or complete business coverage.

## Location requirement

OpenStreetMap search currently requires a location such as `Asaba, Delta, Nigeria`. The integration uses the first comma-separated location component to find a matching administrative area. Results depend on OpenStreetMap mapping coverage and the availability of an administrative boundary.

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

Supported `source` values: `all`, `njs`, `openstreetmap`. For backward compatibility, older `web` and `google_maps` source values are mapped to OpenStreetMap.

The response includes `leads`, `total`, `sourceScope`, provider status/counts, non-fatal `warnings`, and OpenStreetMap attribution when applicable.
