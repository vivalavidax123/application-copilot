import { z } from "zod";
import {
  ApplicationDetailSchema,
  ApplicationSummarySchema,
  GroundingReportSchema,
  LayoutCheckResultSchema,
  MasterProfileSchema,
  ResumeVersionRecordSchema,
} from "@/domain/schemas";

/* -------------------------------------------------------------------------- */
/*                              Response contracts                            */
/* -------------------------------------------------------------------------- */

export const ProfileResponseSchema = z.object({ profile: MasterProfileSchema });

export const ApplicationListResponseSchema = z.object({
  applications: z.array(ApplicationSummarySchema),
  llmProvider: z.string(),
  providerConfigured: z.boolean().optional(),
});

export const ApplicationResponseSchema = z.object({
  application: ApplicationDetailSchema,
  truncatedJd: z.boolean().optional(),
  analysisError: z.string().optional(),
});

export const VersionResponseSchema = z.object({
  version: ResumeVersionRecordSchema,
  application: ApplicationDetailSchema,
});

export const DeleteResponseSchema = z.object({ deleted: z.literal(true), id: z.string() });

export const GroundingFailedBodySchema = z.object({
  code: z.literal("GROUNDING_FAILED"),
  groundingReport: GroundingReportSchema,
  error: z.string(),
});

export const LayoutOverflowBodySchema = z.object({
  code: z.literal("LAYOUT_OVERFLOW"),
  layout: LayoutCheckResultSchema,
  error: z.string(),
});

/* -------------------------------------------------------------------------- */
/*                                   Errors                                   */
/* -------------------------------------------------------------------------- */

export interface ValidationDetail {
  path: string;
  message: string;
}

const ErrorBodySchema = z.looseObject({
  error: z.string().optional(),
  details: z.array(z.object({ path: z.string(), message: z.string() })).optional(),
});

export class ApiError extends Error {
  readonly status: number;
  readonly body: unknown;
  readonly details: ValidationDetail[];

  constructor(message: string, status: number, body: unknown, details: ValidationDetail[] = []) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.body = body;
    this.details = details;
  }
}

export function toApiError(status: number, body: unknown): ApiError {
  const parsed = ErrorBodySchema.safeParse(body);
  const message =
    parsed.success && parsed.data.error
      ? parsed.data.error
      : `Request failed with status ${status}`;
  return new ApiError(message, status, body, parsed.success ? (parsed.data.details ?? []) : []);
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error && error.message.trim() !== "") return error.message;
  return "Something went wrong. Please try again.";
}

export function errorDetails(error: unknown): ValidationDetail[] {
  return error instanceof ApiError ? error.details : [];
}

/* -------------------------------------------------------------------------- */
/*                                   Fetching                                 */
/* -------------------------------------------------------------------------- */

export interface ApiRequestOptions {
  method?: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
  body?: unknown;
  signal?: AbortSignal;
}

export async function readJsonSafe(response: Response): Promise<unknown> {
  try {
    return (await response.json()) as unknown;
  } catch {
    return null;
  }
}

export async function sendRequest(url: string, options: ApiRequestOptions = {}): Promise<Response> {
  const headers: Record<string, string> = { Accept: "application/json" };
  if (options.body !== undefined) headers["Content-Type"] = "application/json";
  try {
    return await fetch(url, {
      method: options.method ?? "GET",
      headers,
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
      cache: "no-store",
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    throw new ApiError("Could not reach the local server. Is it still running?", 0, null);
  }
}

/** Fetches JSON and validates it at runtime before any nested field is trusted. */
export async function apiJson<S extends z.ZodType>(
  url: string,
  schema: S,
  options?: ApiRequestOptions,
): Promise<z.output<S>> {
  const response = await sendRequest(url, options);
  const body = await readJsonSafe(response);
  if (!response.ok) throw toApiError(response.status, body);
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new ApiError("The server returned an unexpected response.", response.status, body);
  }
  return parsed.data;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

/* -------------------------------------------------------------------------- */
/*                                  Formatting                                */
/* -------------------------------------------------------------------------- */

export function formatDateTime(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleString(undefined, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function formatDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return iso;
  return date.toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric" });
}

/** Returns the URL only when it is an absolute http(s) URL; otherwise null. */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}
