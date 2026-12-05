export type DiscoverySource = 'njs' | 'openstreetmap' | 'wikidata';

export interface DiscoveryResult {
  id: string;
  businessName: string;
  source: DiscoverySource;
  sourceLabel: string;
  industry?: string;
  city?: string;
  country?: string;
  address?: string;
  website?: string;
  phone?: string;
  mapsUrl?: string;
  url?: string;
  snippet?: string;
}

type Fetcher = typeof fetch;

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

interface OverpassPayload {
  elements: OverpassElement[];
}

function safeHttpUrl(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value.trim()) return undefined;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' || url.protocol === 'http:' ? url.toString() : undefined;
  } catch {
    return undefined;
  }
}

function cleanLocation(location: string): string {
  return location.split(',')[0]?.trim().replaceAll('"', '').slice(0, 80) ?? '';
}

function escapeOverpassRegex(value: string): string {
  return Array.from(value, (character) =>
    '.*+?^$(){}|[]'.includes(character) || character === String.fromCharCode(92)
      ? String.fromCharCode(92) + character
      : character,
  ).join('');
}

function displayAddress(tags: Record<string, string>, center?: { lat?: number; lon?: number }): string | undefined {
  const street = [tags['addr:housenumber'], tags['addr:street']].filter(Boolean).join(' ');
  const locality = [tags['addr:suburb'], tags['addr:city'], tags['addr:state']].filter(Boolean).join(', ');
  const address = [street, locality, tags['addr:country']].filter(Boolean).join(', ');
  if (address) return address;
  if (center?.lat !== undefined && center?.lon !== undefined) return `Coordinates: ${center.lat}, ${center.lon}`;
  return undefined;
}

function category(tags: Record<string, string>): string | undefined {
  const keys = ['shop', 'office', 'craft', 'amenity', 'healthcare', 'tourism', 'industrial', 'leisure'];
  const key = keys.find((candidate) => tags[candidate] && tags[candidate] !== 'yes');
  return key ? tags[key].replace(/_/g, ' ') : undefined;
}

function responseDetail(body: string): string {
  const normalized = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  return normalized.slice(0, 180);
}

function classifyProviderResponse(body: string): string | undefined {
  const normalized = body.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  if (/OSM3S Response/i.test(normalized) && /runtime error:\s*open64:\s*2\s+No such file or directory/i.test(normalized)) {
    return 'Overpass backend data-file error (open64); provider infrastructure is unhealthy';
  }
  if (/runtime error:/i.test(normalized) || /Error\s*:/i.test(normalized)) {
    return 'Overpass server runtime error: ' + normalized.slice(0, 160);
  }
  return undefined;
}
function isOverpassPayload(value: unknown): value is OverpassPayload {
  return Boolean(
    value
    && typeof value === 'object'
    && !Array.isArray(value)
    && Array.isArray((value as { elements?: unknown }).elements),
  );
}

export async function searchOpenStreetMap(
  query: string,
  location: string,
  fetcher: Fetcher = fetch,
): Promise<DiscoveryResult[]> {
  const areaName = cleanLocation(location);
  if (!areaName) return [];

  const escapedArea = escapeOverpassRegex(areaName);
  const searchTerms = query.toLowerCase().split(/[^a-z0-9]+/).filter((term) => term.length > 2).slice(0, 5);
  const overpassQuery = `[out:json][timeout:18];
area["name"~"^${escapedArea}$",i]["boundary"="administrative"]->.searchArea;
(
  nwr["name"]["shop"](area.searchArea);
  nwr["name"]["office"](area.searchArea);
  nwr["name"]["craft"](area.searchArea);
  nwr["name"]["amenity"~"^(restaurant|cafe|fast_food|bank|pharmacy|hospital|clinic|fuel|car_repair|school|university|marketplace)$"](area.searchArea);
  nwr["name"]["healthcare"](area.searchArea);
  nwr["name"]["tourism"~"^(hotel|guest_house|hostel|motel)$"](area.searchArea);
  nwr["name"]["industrial"](area.searchArea);
  nwr["name"]["leisure"~"^(fitness_centre|sports_centre)$"](area.searchArea);
);
out center tags 40;`;

  const endpoints = [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
    'https://overpass.private.coffee/api/interpreter',
  ];
  const requestBody = new URLSearchParams({ data: overpassQuery }).toString();
  const failures: string[] = [];
  let payload: OverpassPayload | undefined;

  for (const endpoint of endpoints) {
    const host = new URL(endpoint).host;
    try {
      const response = await fetcher(endpoint, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
          'Accept': 'application/json',
          'User-Agent': 'NJS-Global-Discovery/1.0 (business discovery)',
        },
        body: requestBody,
        signal: AbortSignal.timeout(8_000),
      });

      const responseBody = await response.text().catch(() => '');
      if (!response.ok) {
        const detail = responseDetail(responseBody);
        failures.push(`${host}: HTTP ${response.status}${detail ? ` — ${detail}` : ''}`);
        continue;
      }

      const trimmedBody = responseBody.trim();
      if (!trimmedBody || trimmedBody.startsWith('<?xml') || trimmedBody.startsWith('<')) {
        const providerFailure = classifyProviderResponse(trimmedBody);
        const detail = providerFailure ?? responseDetail(trimmedBody);
        failures.push(host + ': ' + (providerFailure ? 'provider-side failure' : 'expected JSON but received ' + (trimmedBody.startsWith('<') ? 'XML/HTML' : 'an empty response')) + (detail ? ' — ' + detail : ''));
        continue;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(trimmedBody);
      } catch {
        failures.push(`${host}: response was not valid JSON`);
        continue;
      }

      if (!isOverpassPayload(parsed)) {
        failures.push(`${host}: JSON response did not contain an elements array`);
        continue;
      }

      payload = parsed;
      break;
    } catch (error) {
      const message = error instanceof Error
        ? (error.name === 'TimeoutError' || error.name === 'AbortError' ? 'request timed out' : error.message)
        : 'request failed';
      failures.push(`${host}: ${message}`);
    }
  }

  if (!payload) {
    throw new Error(`OpenStreetMap search failed: all Overpass endpoints were unavailable. ${failures.join('; ')}`);
  }

  const results = payload.elements.flatMap((element) => {
    const tags = element.tags ?? {};
    const businessName = tags.name?.trim();
    if (!businessName) return [];
    const address = displayAddress(tags, element.center ?? element);
    const website = safeHttpUrl(tags['contact:website'] ?? tags.website);
    const phone = tags['contact:phone'] ?? tags.phone;
    const lat = element.center?.lat ?? element.lat;
    const lon = element.center?.lon ?? element.lon;
    const mapsUrl = lat !== undefined && lon !== undefined
      ? `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=18/${lat}/${lon}`
      : `https://www.openstreetmap.org/search?query=${encodeURIComponent([businessName, areaName].join(' '))}`;
    const haystack = [businessName, category(tags), address, tags.description].filter(Boolean).join(' ').toLowerCase();
    const score = searchTerms.filter((term) => haystack.includes(term)).length;
    return [{
      id: `osm:${element.type ?? 'item'}:${element.id ?? encodeURIComponent(businessName)}`,
      businessName,
      source: 'openstreetmap' as const,
      sourceLabel: 'OpenStreetMap',
      industry: category(tags),
      city: tags['addr:city'] ?? areaName,
      country: tags['addr:country'],
      address,
      website,
      phone,
      mapsUrl,
      url: mapsUrl,
      snippet: tags.description?.slice(0, 400),
      _score: score,
    }];
  });

  return results
    .sort((a, b) => b._score - a._score)
    .slice(0, 30)
    .map(({ _score: _ignored, ...result }) => result);
}


export type GlobalDiscoverySource = DiscoverySource | 'wikidata';

interface WikidataSearchItem {
  id?: string;
  title?: string;
  label?: string;
  description?: string;
  concepturi?: string;
}

interface WikidataSearchPayload {
  search?: WikidataSearchItem[];
}

const BUSINESS_DESCRIPTION = /business|company|corporation|enterprise|manufacturer|retailer|store|shop|restaurant|hotel|bank|school|university|hospital|clinic|organization|organisation|brand|airline|publisher|factory|service provider|nonprofit|non-profit/i;

function isWikidataPayload(value: unknown): value is WikidataSearchPayload {
  return Boolean(value && typeof value === 'object' && Array.isArray((value as { search?: unknown }).search));
}

/**
 * Search Wikidata's public entity search API. This is deliberately a supplementary
 * source: Wikidata is not a comprehensive business directory and may return sparse data.
 */
export async function searchWikidata(
  query: string,
  location: string,
  fetcher: Fetcher = fetch,
): Promise<DiscoveryResult[]> {
  const terms = [query.trim(), location.trim() ? query.trim() + ' ' + location.trim() : '']
    .filter(Boolean);
  const results: DiscoveryResult[] = [];
  const seen = new Set<string>();

  for (const term of terms) {
    const endpoint = new URL('https://www.wikidata.org/w/api.php');
    endpoint.search = new URLSearchParams({
      action: 'wbsearchentities',
      search: term.slice(0, 180),
      language: 'en',
      uselang: 'en',
      type: 'item',
      limit: '10',
      format: 'json',
      origin: '*',
    }).toString();

    const response = await fetcher(endpoint.toString(), {
      method: 'GET',
      headers: {
        Accept: 'application/json',
        'User-Agent': 'NJS Global Discovery/1.0 (https://njs.chijiokeigbo1w.workers.dev/)',
      },
      signal: AbortSignal.timeout(8_000),
    });

    if (!response.ok) {
      throw new Error('Wikidata search failed: HTTP ' + response.status);
    }

    const payload: unknown = await response.json();
    if (!isWikidataPayload(payload)) {
      throw new Error('Wikidata search returned an unexpected response');
    }

    for (const item of payload.search ?? []) {
      const id = item.id ?? item.title;
      const name = (item.label ?? item.title ?? '').trim();
      if (!id || !/^Q\d+$/.test(id) || !name || seen.has(id)) continue;
      const description = item.description?.trim() ?? '';
      // Keep results business-oriented; don't turn every loosely related Wikidata
      // person, place, or concept into a purported business lead.
      if (description && !BUSINESS_DESCRIPTION.test(description)) continue;
      if (!description && !query.toLowerCase().split(/\W+/).some((word) => word.length > 3 && name.toLowerCase().includes(word))) continue;

      seen.add(id);
      results.push({
        id: 'wikidata:' + id,
        businessName: name,
        source: 'wikidata' as const,
        sourceLabel: 'Wikidata',
        industry: description || undefined,
        city: location.split(',')[0]?.trim() || undefined,
        url: 'https://www.wikidata.org/wiki/' + id,
        snippet: description ? description + ' · Wikidata knowledge-base entry; verify current business details independently.' : 'Wikidata knowledge-base entry; verify current business details independently.',
      });
    }

    if (results.length >= 15) break;
  }

  return results.slice(0, 15);
}
