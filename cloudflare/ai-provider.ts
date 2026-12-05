import { generateOpenAIText, type OpenAIEnv } from './openai';

export interface AIProviderEnv extends OpenAIEnv {
  GEMINI_API_KEY?: string;
}

async function providerError(provider: string, response: Response): Promise<string> {
  const body = await response.text().catch(() => "");
  let detail = "";

  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string; code?: string; status?: string };
    };
    detail = [
      parsed.error?.message,
      parsed.error?.code,
      parsed.error?.status,
    ].filter(Boolean).join(" / ");
  } catch {
    detail = body.replace(/\s+/g, " ").trim();
  }

  return `${provider} API request failed with status ${response.status}${detail ? `: ${detail.slice(0, 400)}` : "."}`;
}

export async function generateAIText(
  env: AIProviderEnv,
  prompt: string,
  fetcher: typeof fetch = fetch,
): Promise<string | null> {
  const failures: string[] = [];

  // Gemini is the primary provider. OpenAI is used only if Gemini is
  // unavailable, unconfigured, or returns an error.
  if (env.GEMINI_API_KEY?.trim()) {
    try {
      const response = await fetcher(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.5-flash-lite:generateContent',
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
        throw new Error(await providerError('Gemini', response));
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
      const message = error instanceof Error ? error.message : 'Gemini request failed';
      failures.push(message);
      console.error('[NJS AI] Gemini provider failed:', message);
    }
  }

  if (env.OPENAI_API_KEY?.trim()) {
    try {
      return await generateOpenAIText(env, prompt, fetcher);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'OpenAI request failed';
      failures.push(message);
      console.error('[NJS AI] OpenAI fallback provider failed:', message);
    }
  }

  if (failures.length) {
    throw new Error(`All configured AI providers failed: ${failures.join('; ')}`);
  }

  return null;
}
