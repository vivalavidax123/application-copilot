import type { ExtractedJd, GapAnalysis, MasterProfile, TailoredSelection } from "@/domain/schemas";
import { LlmConfigurationError, LlmProviderError } from "./errors";
import { GeminiLlmProvider } from "./gemini";
import { MockLlmProvider } from "./mock";

export { LlmConfigurationError, LlmProviderError };

export interface JdExtractionHints {
  company?: string;
  roleTitle?: string;
}

export interface LlmProvider {
  readonly name: string;
  extractJd(jdText: string, hints?: JdExtractionHints): Promise<ExtractedJd>;
  tailorResume(
    profile: MasterProfile,
    extractedJd: ExtractedJd,
    gapAnalysis: GapAnalysis,
  ): Promise<TailoredSelection>;
}

export const SUPPORTED_LLM_PROVIDERS = ["mock", "gemini"] as const;
export const DEFAULT_GEMINI_MODEL = "gemini-2.5-flash";

/** Selects the provider from environment variables (defaults to the offline mock). */
export function getLlmProvider(env: NodeJS.ProcessEnv = process.env): LlmProvider {
  const providerName = env.LLM_PROVIDER?.trim().toLowerCase() || "mock";

  if (providerName === "mock") return new MockLlmProvider();

  if (providerName === "gemini") {
    const apiKey = env.GEMINI_API_KEY?.trim();
    if (!apiKey) {
      throw new LlmConfigurationError(
        "GEMINI_API_KEY is required when LLM_PROVIDER=gemini. Set it in your environment or switch LLM_PROVIDER to mock.",
      );
    }
    const model = env.GEMINI_MODEL?.trim() || DEFAULT_GEMINI_MODEL;
    return new GeminiLlmProvider({ apiKey, model });
  }

  throw new LlmConfigurationError(
    `Unsupported LLM_PROVIDER "${providerName.slice(0, 50)}". Supported values: ${SUPPORTED_LLM_PROVIDERS.join(", ")}.`,
  );
}
