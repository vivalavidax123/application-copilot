import { NextResponse } from "next/server";
import { z } from "zod";
import { CorruptedDatabaseRecordError, RecordNotFoundError } from "@/lib/db/repository";
import { LlmConfigurationError, LlmProviderError } from "@/lib/llm/errors";

/** Applied to every API response: application data is personal and must never be cached. */
export const PRIVATE_NO_STORE_HEADERS = { "Cache-Control": "private, no-store" } as const;

/** Locks down the resume preview document: inline styles only, no scripts or network access. */
export const PREVIEW_CSP_HEADER =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";

export function jsonResponse(
  body: unknown,
  init?: { status?: number; headers?: HeadersInit },
): NextResponse {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(PRIVATE_NO_STORE_HEADERS)) {
    headers.set(key, value);
  }
  return NextResponse.json(body, { status: init?.status ?? 200, headers });
}

/** Raised when a request body is missing or is not valid JSON. */
export class InvalidJsonBodyError extends Error {
  constructor(message = "Invalid JSON request body") {
    super(message);
    this.name = "InvalidJsonBodyError";
  }
}

async function readBodyText(request: Request): Promise<string> {
  try {
    return await request.text();
  } catch {
    throw new InvalidJsonBodyError();
  }
}

function parseJsonText(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new InvalidJsonBodyError();
  }
}

/** Reads and parses a required JSON body. */
export async function parseJsonBody(request: Request): Promise<unknown> {
  const text = await readBodyText(request);
  if (text.trim() === "") throw new InvalidJsonBodyError();
  return parseJsonText(text);
}

/** Reads an optional JSON body: an empty body is treated as `{}`. */
export async function parseOptionalJsonBody(request: Request): Promise<unknown> {
  const text = await readBodyText(request);
  if (text.trim() === "") return {};
  return parseJsonText(text);
}

export interface ValidationDetail {
  path: string;
  message: string;
}

export function formatZodDetails(error: z.ZodError): ValidationDetail[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map((segment) => String(segment)).join(".") : "(root)",
    message: issue.message,
  }));
}

/** Maps any thrown value to a safe JSON error response. Never leaks stack traces or paths. */
export function handleApiError(error: unknown): NextResponse {
  if (error instanceof InvalidJsonBodyError) {
    return jsonResponse({ error: "Invalid JSON request body" }, { status: 400 });
  }
  if (error instanceof z.ZodError) {
    return jsonResponse(
      { error: "Validation failed", details: formatZodDetails(error) },
      { status: 400 },
    );
  }
  if (error instanceof RecordNotFoundError) {
    return jsonResponse({ error: error.message }, { status: 404 });
  }
  if (error instanceof LlmConfigurationError) {
    return jsonResponse({ error: error.message }, { status: 503 });
  }
  if (error instanceof LlmProviderError) {
    const status = /must not be empty/i.test(error.message) ? 400 : 502;
    return jsonResponse({ error: error.message }, { status });
  }
  if (error instanceof CorruptedDatabaseRecordError) {
    return jsonResponse({ error: "Stored record could not be read" }, { status: 500 });
  }
  return jsonResponse({ error: "Internal server error" }, { status: 500 });
}

const MAX_FILENAME_STEM_LENGTH = 120;

/**
 * Builds a safe ASCII attachment filename (`[a-z0-9-]` plus `.pdf`). The result
 * never contains quotes, newlines, path separators or non-ASCII bytes.
 */
export function sanitizePdfFilename(parts: readonly string[]): string {
  const stem = parts
    .map((part) =>
      String(part)
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, "-"),
    )
    .join("-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, MAX_FILENAME_STEM_LENGTH)
    .replace(/-+$/g, "");
  return stem === "" ? "resume.pdf" : `${stem}.pdf`;
}
