import { generateOpenAIText, type OpenAIEnv } from './openai';

export interface AIProviderEnv extends OpenAIEnv {
  GEMINI_API_KEY?: string;
}

export async function generateAIText(
  env: AIProviderEnv,
  prompt: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const failures: string[] = [];

  if (env.OPENAI_API_KEY?.trim()) {
    try {
      return await generateOpenAIText(env, prompt, fetcher);
    } catch (error) {
      failures.push(error instanceof Error ? error.message : 'OpenAI request failed');
    }
  }

  if (env.GEMINI_API_KEY?.trim()) {
    try {
      const response = await fetcher(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent',
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-goog-api-key': env.GEMINI_API_KEY.trim(),
          },
          body: JSON.stringify({
            contents: [{ parts: [{ text: prompt }] }],
            generationConfig: { temperature: 0.35, maxOutputTokens: 1200 },
          }),
          signal: AbortSignal.timeout(30_000),
        },
      );

      if (!response.ok) {
        throw new Error(`Gemini API request failed with status ${response.status}.`);
      }

      const data = await response.json() as {
        candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
      };
      const result = data.candidates?.[0]?.content?.parts
        ?.map((part) => part.text ?? '')
        .join('')
        .trim();

      if (!result) throw new Error('Gemini returned no text output.');
      return result;
    } catch (error) {
      failures.push(error instanceof Error ? error.message : 'Gemini request failed');
    }
  }

  if (failures.length) {
    throw new Error(`All configured AI providers failed: ${failures.join('; ')}`);
  }

  return null;
}
