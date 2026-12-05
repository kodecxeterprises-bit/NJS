# NJS Global Discovery

NJS AI Lead Discovery can search three independent sources:

- **NJS Community** — completed business profiles in the NJS database.
- **Google Maps** — Google Places API (New) text-search results. Listings are labelled Google Maps and link to the original Maps listing.
- **External web** — public web-search results returned by Tavily, with links to the original pages.

The UI defaults to **All sources** and lets a user choose one source. Results are deduplicated by business name, preferring NJS, then Google Maps, then external web. External listings are not NJS members, are not NJS-verified, and are not automatically saved into the NJS business directory. Google Maps content is returned live for the search response and is not persisted by this feature.

## Configure provider keys

Set these as **Cloudflare Worker secrets** for the `njs` Worker. Do not add real keys to GitHub, `.env.example`, frontend variables, or source files.

### Google Maps

1. Open Google Cloud Console and select the project used for Maps.
2. Enable **Places API (New)**.
3. Configure billing and API-key restrictions according to your Google Maps Platform account.
4. Create a server-side API key and add it to the Worker as `GOOGLE_MAPS_API_KEY`.

Official setup: https://developers.google.com/maps/documentation/places/web-service/get-api-key

The implementation calls `POST https://places.googleapis.com/v1/places:searchText` with an explicit field mask to avoid requesting unnecessary fields.

### External web search

1. Create an API key at https://tavily.com/.
2. Add it to the Worker as `TAVILY_API_KEY`.

The implementation uses Tavily's `POST https://api.tavily.com/search` endpoint with basic search depth and a maximum of 10 results.

## Missing keys and provider errors

Both providers are optional. If a key is missing or a provider request fails, the endpoint returns available results from the other sources and includes a warning in the response. NJS-only discovery continues to work without external keys.

Google Maps Platform and Tavily may charge for usage. Review each provider's pricing, quotas, terms, and data-use policies before enabling the keys in production. Restrict keys and set usage limits where available.

## API

Authenticated endpoint: `POST /api/leads/generate`

Example request:

```json
{
  "query": "computer repair shops",
  "industry": "IT services",
  "location": "Asaba, Nigeria",
  "source": "all"
}
```

Supported `source` values: `all`, `njs`, `google_maps`, `web`.

The response includes `leads`, `total`, `sourceScope`, provider availability/counts, and non-fatal `warnings`. Every result includes `source` and `sourceLabel`.
