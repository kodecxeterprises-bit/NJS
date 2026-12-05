import test from 'node:test';
import assert from 'node:assert/strict';
import { searchOpenStreetMap } from './business-discovery';

const listing = {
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
};

test('OpenStreetMap search queries Overpass and normalizes business listings', async () => {
  let requestUrl = '';
  let requestBody = '';
  const results = await searchOpenStreetMap(
    'computer repair shops',
    'Asaba, Delta, Nigeria',
    async (input, init) => {
      requestUrl = String(input);
      requestBody = String(init?.body ?? '');
      return Response.json({ elements: [listing] });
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

test('OpenStreetMap search falls back after an HTTP 521 response', async () => {
  const attempted: string[] = [];
  const results = await searchOpenStreetMap('shops', 'Asaba', async (input) => {
    const url = String(input);
    attempted.push(url);
    if (url.includes('overpass-api.de')) return new Response('origin unavailable', { status: 521 });
    return Response.json({ elements: [listing] });
  });

  assert.deepEqual(attempted, [
    'https://overpass-api.de/api/interpreter',
    'https://overpass.kumi.systems/api/interpreter',
  ]);
  assert.equal(results[0].businessName, 'Example Computer Repairs');
});

test('OpenStreetMap search treats XML/HTML success responses as provider failures and continues fallback', async () => {
  const attempted: string[] = [];
  const results = await searchOpenStreetMap('shops', 'Asaba', async (input) => {
    const url = String(input);
    attempted.push(url);
    if (url.includes('overpass-api.de')) {
      return new Response('<?xml version="1.0"?><html>upstream error</html>', {
        status: 200,
        headers: { 'Content-Type': 'text/html' },
      });
    }
    if (url.includes('overpass.kumi.systems')) {
      return new Response('<?xml version="1.0"?><osm><remark>busy</remark></osm>', {
        status: 200,
        headers: { 'Content-Type': 'application/xml' },
      });
    }
    return Response.json({ elements: [listing] });
  });

  assert.equal(attempted.length, 3);
  assert.match(attempted[2], /overpass\.private\.coffee/);
  assert.equal(results[0].businessName, 'Example Computer Repairs');
});

test('OpenStreetMap search falls back when a provider returns malformed JSON', async () => {
  const attempted: string[] = [];
  const results = await searchOpenStreetMap('shops', 'Asaba', async (input) => {
    attempted.push(String(input));
    if (attempted.length === 1) return new Response('{not-json', { status: 200 });
    return Response.json({ elements: [listing] });
  });

  assert.equal(attempted.length, 2);
  assert.equal(results[0].businessName, 'Example Computer Repairs');
});

test('OpenStreetMap search falls back when a provider returns JSON without an elements array', async () => {
  const attempted: string[] = [];
  const results = await searchOpenStreetMap('shops', 'Asaba', async () => {
    attempted.push('attempt');
    return attempted.length === 1
      ? Response.json({ message: 'temporarily unavailable' })
      : Response.json({ elements: [listing] });
  });

  assert.equal(attempted.length, 2);
  assert.equal(results[0].businessName, 'Example Computer Repairs');
});

test('OpenStreetMap search continues after a provider timeout', async () => {
  let attempts = 0;
  const results = await searchOpenStreetMap('shops', 'Asaba', async () => {
    attempts += 1;
    if (attempts === 1) throw new DOMException('The operation timed out', 'TimeoutError');
    return Response.json({ elements: [listing] });
  });

  assert.equal(attempts, 2);
  assert.equal(results[0].businessName, 'Example Computer Repairs');
});

test('OpenStreetMap provider failures are described after all fallback endpoints fail', async () => {
  await assert.rejects(
    searchOpenStreetMap('shops', 'Asaba', async (input) => {
      const url = String(input);
      if (url.includes('overpass-api.de')) return new Response('busy', { status: 429 });
      if (url.includes('overpass.kumi.systems')) return new Response('<?xml version="1.0"?><html>busy</html>');
      return new Response('{broken', { status: 200 });
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /all Overpass endpoints were unavailable/);
      assert.match(error.message, /HTTP 429/);
      assert.match(error.message, /XML\/HTML/);
      assert.match(error.message, /not valid JSON/);
      return true;
    },
  );
});

test('OpenStreetMap search identifies OSM3S open64 failures as provider infrastructure errors', async () => {
  await assert.rejects(
    searchOpenStreetMap('shops', 'Asaba', async (input) => {
      const url = String(input);
      if (url.includes('overpass-api.de')) return new Response('origin unavailable', { status: 521 });
      return new Response(
        '<?xml version="1.0"?><osm3s><remark>OSM3S Response Error: runtime error: open64: 2 No such file or directory /</remark></osm3s>',
        { status: 200, headers: { 'Content-Type': 'application/xml' } },
      );
    }),
    (error: unknown) => {
      assert.ok(error instanceof Error);
      assert.match(error.message, /all Overpass endpoints were unavailable/);
      assert.match(error.message, /provider-side failure/);
      assert.match(error.message, /Overpass backend data-file error \(open64\)/);
      return true;
    },
  );
});


test('Wikidata search normalizes business-oriented entity results', async () => {
  let requestUrl = '';
  const { searchWikidata } = await import('./business-discovery');
  const results = await searchWikidata(
    'computer repair',
    'Asaba, Delta, Nigeria',
    async (input) => {
      requestUrl = String(input);
      return Response.json({
        search: [
          { id: 'Q12345', label: 'Example Computer Services', description: 'computer services company' },
          { id: 'Q54321', label: 'Unrelated Person', description: 'human being' },
          { id: 'Q12345', label: 'Example Computer Services', description: 'computer services company' },
        ],
      });
    },
  );

  assert.match(requestUrl, /wikidata\.org\/w\/api\.php/);
  assert.equal(results.length, 1);
  assert.equal(results[0].source, 'wikidata');
  assert.equal(results[0].sourceLabel, 'Wikidata');
  assert.equal(results[0].businessName, 'Example Computer Services');
  assert.equal(results[0].url, 'https://www.wikidata.org/wiki/Q12345');
});

test('Wikidata search fails gracefully on provider HTTP errors', async () => {
  const { searchWikidata } = await import('./business-discovery');
  await assert.rejects(
    searchWikidata('accounting firms', 'Lagos, Nigeria', async () => new Response('busy', { status: 503 })),
    /Wikidata search failed: HTTP 503/,
  );
});
