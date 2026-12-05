import test from 'node:test';
import assert from 'node:assert/strict';
import { searchExternalWeb, searchGooglePlaces } from './business-discovery';

test('Google Places results are normalized and retain Google Maps attribution links', async () => {
  let requestUrl = '';
  let requestHeaders = new Headers();
  const results = await searchGooglePlaces(
    'maps-test-key',
    'computer repair shops',
    'Asaba, Nigeria',
    async (input, init) => {
      requestUrl = String(input);
      requestHeaders = new Headers(init?.headers);
      return Response.json({
        places: [{
          id: 'place-123',
          displayName: { text: 'Example Computer Repairs' },
          primaryTypeDisplayName: { text: 'Computer repair service' },
          formattedAddress: 'Asaba, Delta, Nigeria',
          websiteUri: 'https://example.com',
          googleMapsUri: 'https://maps.google.com/?cid=123',
          nationalPhoneNumber: '+234 800 000 0000',
          rating: 4.5,
          userRatingCount: 27,
        }],
      });
    },
  );

  assert.equal(requestUrl, 'https://places.googleapis.com/v1/places:searchText');
  assert.equal(requestHeaders.get('X-Goog-Api-Key'), 'maps-test-key');
  assert.match(requestHeaders.get('X-Goog-FieldMask') ?? '', /places.googleMapsUri/);
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'google_maps');
  assert.equal(results[0].businessName, 'Example Computer Repairs');
  assert.equal(results[0].mapsUrl, 'https://maps.google.com/?cid=123');
  assert.equal(results[0].rating, 4.5);
});

test('external web results are normalized and reject unsafe URLs', async () => {
  let authorization = '';
  const results = await searchExternalWeb(
    'tavily-test-key',
    'packaging suppliers',
    'Lagos, Nigeria',
    async (_input, init) => {
      authorization = new Headers(init?.headers).get('Authorization') ?? '';
      return Response.json({
        results: [
          { title: 'Example Packaging Ltd', url: 'https://example.com/about', content: 'Packaging supplier in Lagos.' },
          { title: 'Unsafe result', url: 'javascript:alert(1)', content: 'Ignore this.' },
        ],
      });
    },
  );

  assert.equal(authorization, 'Bearer tavily-test-key');
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'external_web');
  assert.equal(results[0].businessName, 'Example Packaging Ltd');
  assert.equal(results[0].url, 'https://example.com/about');
});

test('provider failures are surfaced to the route for graceful handling', async () => {
  await assert.rejects(
    searchGooglePlaces('key', 'shops', 'Asaba', async () => new Response('quota exceeded', { status: 429 })),
    /Google Maps search failed \(429\)/,
  );
});
