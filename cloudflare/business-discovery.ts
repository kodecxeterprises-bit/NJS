export type DiscoverySource = 'njs' | 'openstreetmap';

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
  return location.split(',')[0]?.trim().replace(/[.*+?^${}()|[\]\\]/g, '').slice(0, 80) ?? '';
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

export async function searchOpenStreetMap(
  query: string,
  location: string,
  fetcher: Fetcher = fetch,
): Promise<DiscoveryResult[]> {
  const areaName = cleanLocation(location);
  if (!areaName) return [];

  const escapedArea = areaName.replace(/"/g, '');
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

  const response = await fetcher('https://overpass-api.de/api/interpreter', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
      'User-Agent': 'NJS-Global-Discovery/1.0 (business discovery)',
    },
    body: new URLSearchParams({ data: overpassQuery }).toString(),
    signal: AbortSignal.timeout(22_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`OpenStreetMap search failed (${response.status})${detail ? `: ${detail.slice(0, 160)}` : ''}`);
  }

  const payload = await response.json() as {
    elements?: Array<{
      type?: string;
      id?: number;
      lat?: number;
      lon?: number;
      center?: { lat?: number; lon?: number };
      tags?: Record<string, string>;
    }>;
  };

  const results = (payload.elements ?? []).flatMap((element) => {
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
