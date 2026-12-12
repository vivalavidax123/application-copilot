/** Raised when the LLM provider is misconfigured (unknown provider, missing key). */
export class LlmConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmConfigurationError";
  }
}

/** Raised when a provider call fails or keeps returning invalid output. */
export class LlmProviderError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LlmProviderError";
  }
}
