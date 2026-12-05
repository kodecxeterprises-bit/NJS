import test from 'node:test';
import assert from 'node:assert/strict';
import { generateAIText } from './ai-provider';

test('OpenAI is the primary provider when both providers are configured', async () => {
  const calls: string[] = [];
  const result = await generateAIText(
    { OPENAI_API_KEY: 'openai-test', GEMINI_API_KEY: 'gemini-test' },
    'Test prompt',
    async (input) => {
      calls.push(String(input));
      return Response.json({ output_text: 'OpenAI result' });
    },
  );

  assert.equal(result, 'OpenAI result');
  assert.deepEqual(calls, ['https://api.openai.com/v1/responses']);
});

test('Gemini is used when OpenAI fails', async () => {
  const calls: string[] = [];
  const result = await generateAIText(
    { OPENAI_API_KEY: 'openai-test', GEMINI_API_KEY: 'gemini-test' },
    'Test prompt',
    async (input) => {
      calls.push(String(input));
      if (String(input).includes('api.openai.com')) {
        return new Response('unavailable', { status: 503 });
      }
      return Response.json({
        candidates: [{ content: { parts: [{ text: 'Gemini fallback result' }] } }],
      });
    },
  );

  assert.equal(result, 'Gemini fallback result');
  assert.equal(calls.length, 2);
  assert.match(calls[1], /generativelanguage.googleapis.com/);
});

test('Gemini is used when OpenAI is not configured', async () => {
  const result = await generateAIText(
    { GEMINI_API_KEY: 'gemini-test' },
    'Test prompt',
    async () => Response.json({
      candidates: [{ content: { parts: [{ text: 'Gemini result' }] } }],
    }),
  );

  assert.equal(result, 'Gemini result');
});

test('returns null when no AI provider is configured', async () => {
  assert.equal(await generateAIText({}, 'Test prompt'), null);
});

test('reports failure when all configured providers fail', async () => {
  await assert.rejects(
    generateAIText(
      { OPENAI_API_KEY: 'openai-test', GEMINI_API_KEY: 'gemini-test' },
      'Test prompt',
      async () => new Response('unavailable', { status: 503 }),
    ),
    /All configured AI providers failed/,
  );
});
