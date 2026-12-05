import test from 'node:test';
import assert from 'node:assert/strict';
import { searchOpenStreetMap } from './business-discovery';

test('OpenStreetMap search queries Overpass and normalizes business listings with attribution links', async () => {
  let requestUrl = '';
  let requestBody = '';
  const results = await searchOpenStreetMap(
    'computer repair shops',
    'Asaba, Delta, Nigeria',
    async (input, init) => {
      requestUrl = String(input);
      requestBody = String(init?.body ?? '');
      return Response.json({
        elements: [{
          type: 'node',
          id: 123,
          lat: 6.198,
          lon: 6.731,
          tags: {
            name: 'Example Computer Repairs',
            shop: 'computer',
            'addr:street': 'Nnebisi Road',
            'addr:city': 'Asaba',
            website: 'https://example.com',
            phone: '+234 800 000 0000',
          },
        }],
      });
    },
  );

  assert.equal(requestUrl, 'https://overpass-api.de/api/interpreter');
  assert.match(new URLSearchParams(requestBody).get('data') ?? '', /area\["name"~"\^Asaba\$"/);
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'openstreetmap');
  assert.equal(results[0].sourceLabel, 'OpenStreetMap');
  assert.equal(results[0].businessName, 'Example Computer Repairs');
  assert.equal(results[0].website, 'https://example.com/');
  assert.match(results[0].mapsUrl ?? '', /openstreetmap\.org/);
});

test('OpenStreetMap search returns no results when no location is supplied', async () => {
  let called = false;
  const results = await searchOpenStreetMap('shops', '', async () => {
    called = true;
    return Response.json({ elements: [] });
  });
  assert.equal(called, false);
  assert.deepEqual(results, []);
});

test('OpenStreetMap search falls back when the primary Overpass endpoint returns 521', async () => {
  const attempted: string[] = [];
  const results = await searchOpenStreetMap('shops', 'Asaba', async (input) => {
    const url = String(input);
    attempted.push(url);
    if (url.includes('overpass-api.de')) return new Response('origin unavailable', { status: 521 });
    return Response.json({ elements: [{
      type: 'node',
      id: 456,
      lat: 6.2,
      lon: 6.7,
      tags: { name: 'Fallback Listing', shop: 'computer' },
    }] });
  });

  assert.deepEqual(attempted, [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]);
  assert.equal(results[0].businessName, 'Fallback Listing');
});

test('OpenStreetMap provider failures are surfaced after all fallback endpoints fail', async () => {
  await assert.rejects(
    searchOpenStreetMap('shops', 'Asaba', async () => new Response('busy', { status: 429 })),
    /all Overpass endpoints were unavailable/,
  );
});
