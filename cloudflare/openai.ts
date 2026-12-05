export interface OpenAIEnv {
  OPENAI_API_KEY?: string;
  OPENAI_MODEL?: string;
}

interface OpenAIResponseContent {
  type?: string;
  text?: string;
}

interface OpenAIResponseOutput {
  type?: string;
  content?: OpenAIResponseContent[];
}

interface OpenAIResponse {
  output_text?: string;
  output?: OpenAIResponseOutput[];
}

async function providerError(response: Response): Promise<string> {
  const body = await response.text().catch(() => "");
  let detail = "";

  try {
    const parsed = JSON.parse(body) as {
      error?: { message?: string; code?: string; type?: string };
    };
    detail = [
      parsed.error?.message,
      parsed.error?.code,
      parsed.error?.type,
    ].filter(Boolean).join(" / ");
  } catch {
    detail = body.replace(/\s+/g, " ").trim();
  }

  return `OpenAI API request failed with status ${response.status}${detail ? `: ${detail.slice(0, 400)}` : "."}`;
}

export async function generateOpenAIText(
  env: OpenAIEnv,
  input: string,
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const apiKey = env.OPENAI_API_KEY?.trim();
  if (!apiKey) {
    throw new Error("OpenAI is not configured.");
  }

  const model = env.OPENAI_MODEL?.trim() || "gpt-6-luna";

  const response = await fetcher(
    "https://api.openai.com/v1/responses",
    {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        input,
        max_output_tokens: 1200,
      }),
      signal: AbortSignal.timeout(30_000),
    },
  );

  if (!response.ok) {
    throw new Error(await providerError(response));
  }

  const data = (await response.json()) as OpenAIResponse;
  const outputText = data.output_text?.trim();

  const extractedText =
    outputText ||
    data.output
      ?.flatMap((item) => item.content ?? [])
      .filter(
        (item) =>
          item.type === "output_text" &&
          typeof item.text === "string",
      )
      .map((item) => item.text?.trim() ?? "")
      .filter(Boolean)
      .join("\n") ||
    "";

  if (!extractedText) {
    throw new Error("OpenAI returned no text output.");
  }

  return extractedText;
}
