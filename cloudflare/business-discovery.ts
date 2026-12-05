export type DiscoverySource = 'njs' | 'google_maps' | 'external_web';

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
  rating?: number;
  reviewCount?: number;
  isVerified?: boolean;
  businessProfile?: unknown;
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

export async function searchGooglePlaces(
  apiKey: string,
  query: string,
  location: string,
  fetcher: Fetcher = fetch,
): Promise<DiscoveryResult[]> {
  const textQuery = [query, location].filter(Boolean).join(' in ').slice(0, 400);
  const response = await fetcher('https://places.googleapis.com/v1/places:searchText', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Goog-Api-Key': apiKey,
      'X-Goog-FieldMask': [
        'places.id',
        'places.displayName',
        'places.primaryTypeDisplayName',
        'places.formattedAddress',
        'places.websiteUri',
        'places.googleMapsUri',
        'places.nationalPhoneNumber',
        'places.rating',
        'places.userRatingCount',
      ].join(','),
    },
    body: JSON.stringify({ textQuery, pageSize: 10 }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`Google Maps search failed (${response.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`);
  }

  const payload = await response.json() as {
    places?: Array<{
      id?: string;
      displayName?: { text?: string };
      primaryTypeDisplayName?: { text?: string };
      formattedAddress?: string;
      websiteUri?: string;
      googleMapsUri?: string;
      nationalPhoneNumber?: string;
      rating?: number;
      userRatingCount?: number;
    }>;
  };

  return (payload.places ?? []).flatMap((place) => {
    const businessName = place.displayName?.text?.trim();
    if (!businessName) return [];
    const address = place.formattedAddress;
    const mapsUrl = safeHttpUrl(place.googleMapsUri)
      ?? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent([businessName, address].filter(Boolean).join(' '))}`;
    return [{
      id: `google:${place.id ?? encodeURIComponent(businessName)}`,
      businessName,
      source: 'google_maps' as const,
      sourceLabel: 'Google Maps',
      industry: place.primaryTypeDisplayName?.text,
      address,
      website: safeHttpUrl(place.websiteUri),
      phone: place.nationalPhoneNumber,
      mapsUrl,
      rating: typeof place.rating === 'number' ? place.rating : undefined,
      reviewCount: typeof place.userRatingCount === 'number' ? place.userRatingCount : undefined,
    }];
  });
}

export async function searchExternalWeb(
  apiKey: string,
  query: string,
  location: string,
  fetcher: Fetcher = fetch,
): Promise<DiscoveryResult[]> {
  const searchQuery = [
    query,
    location ? `in ${location}` : '',
    'business company supplier service provider',
  ].filter(Boolean).join(' ').slice(0, 390);

  const response = await fetcher('https://api.tavily.com/search', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      query: searchQuery,
      search_depth: 'basic',
      max_results: 10,
      include_answer: false,
      include_raw_content: false,
    }),
    signal: AbortSignal.timeout(12_000),
  });

  if (!response.ok) {
    const detail = await response.text().catch(() => '');
    throw new Error(`External web search failed (${response.status})${detail ? `: ${detail.slice(0, 180)}` : ''}`);
  }

  const payload = await response.json() as {
    results?: Array<{ title?: string; url?: string; content?: string }>;
  };

  return (payload.results ?? []).flatMap((item, index) => {
    const url = safeHttpUrl(item.url);
    const businessName = item.title?.trim();
    if (!url || !businessName) return [];
    return [{
      id: `web:${url}`,
      businessName,
      source: 'external_web' as const,
      sourceLabel: 'External web',
      website: url,
      url,
      snippet: item.content?.trim().slice(0, 500),
    }];
  });
}
