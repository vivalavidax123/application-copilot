import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  LayoutCheckResultSchema,
  type ApplicationDetail,
  type ApplicationSummary,
  type AssembledResume,
  type ExtractedJd,
  type GroundingReport,
  type LayoutDensity,
  type MasterProfile,
  type ResumeVersionRecord,
  type TailoredSelection,
} from "@/domain/schemas";
import { PREVIEW_CSP_HEADER, sanitizePdfFilename } from "@/lib/api/http";
import {
  handleAnalyzeApplication,
  handleCreateApplication,
  handleCreateManualVersion,
  handleDeleteApplication,
  handleExportVersionPdf,
  handleGetApplication,
  handleGetProfile,
  handleListApplications,
  handlePatchApplication,
  handlePreviewVersion,
  handlePutProfile,
  handleResetProfile,
  handleTailorApplication,
  type ApiDependencies,
} from "@/lib/api/services";
import { safeExternalUrl } from "@/lib/client/api";
import { createDbClient, type DbClient } from "@/lib/db/client";
import { AppRepository } from "@/lib/db/repository";
import { LlmConfigurationError, LlmProviderError } from "@/lib/llm/errors";
import { MockLlmProvider } from "@/lib/llm/mock";
import type { LlmProvider } from "@/lib/llm/provider";
import type { PdfRenderer, PdfRenderResult } from "@/lib/pdf/playwright-pdf";
import { SAMPLE_APPLICATION_JD } from "@/lib/sample-jd";
import { loadDemoProfile } from "../fixtures";
import { makeTempDir, removeTempDir } from "../temp-dir";

/* -------------------------------------------------------------------------- */
/*                                   Harness                                  */
/* -------------------------------------------------------------------------- */

class FakePdfRenderer implements PdfRenderer {
  calls: Array<{ html: string; density: LayoutDensity }> = [];

  constructor(public pageCount = 1) {}

  async renderHtmlToPdf(html: string, density: LayoutDensity = "normal"): Promise<PdfRenderResult> {
    this.calls.push({ html, density });
    return {
      pdfBytes: new TextEncoder().encode("%PDF-1.4\n% fake test document\n%%EOF\n"),
      layout: LayoutCheckResultSchema.parse({
        pageCount: this.pageCount,
        fitsOnePage: this.pageCount === 1,
        density,
      }),
    };
  }
}

class FailingLlmProvider implements LlmProvider {
  readonly name = "failing";

  async extractJd(): Promise<ExtractedJd> {
    throw new LlmProviderError("Upstream model returned invalid output");
  }

  async tailorResume(): Promise<TailoredSelection> {
    throw new LlmProviderError("Upstream model returned invalid output");
  }
}

let tempDir: string;
let dbClient: DbClient;
let repo: AppRepository;
let renderer: FakePdfRenderer;
let deps: ApiDependencies;

beforeEach(() => {
  tempDir = makeTempDir();
  dbClient = createDbClient(`file:${path.join(tempDir, "api.db")}`);
  repo = new AppRepository(dbClient);
  renderer = new FakePdfRenderer(1);
  deps = { repo, llmProvider: new MockLlmProvider(), pdfRenderer: renderer };
});

afterEach(async () => {
  dbClient.close();
  await removeTempDir(tempDir);
});

const BASE_URL = "http://localhost:3000";

function jsonRequest(pathname: string, method: string, body?: unknown): Request {
  return new Request(`${BASE_URL}${pathname}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function rawRequest(pathname: string, method: string, body?: string): Request {
  return new Request(`${BASE_URL}${pathname}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body,
  });
}

async function readJson<T = Record<string, unknown>>(response: Response): Promise<T> {
  return (await response.json()) as T;
}

function expectNoStore(response: Response): void {
  expect(response.headers.get("cache-control")).toBe("private, no-store");
}

const sampleInput = {
  company: SAMPLE_APPLICATION_JD.company,
  roleTitle: SAMPLE_APPLICATION_JD.roleTitle,
  jobUrl: SAMPLE_APPLICATION_JD.jobUrl,
  jdText: SAMPLE_APPLICATION_JD.jdText,
};

async function createApp(
  overrides: Record<string, unknown> = {},
  dependencies: ApiDependencies = deps,
): Promise<ApplicationDetail> {
  const response = await handleCreateApplication(
    jsonRequest("/api/applications", "POST", { ...sampleInput, ...overrides }),
    dependencies,
  );
  expect(response.status).toBe(201);
  return (await readJson<{ application: ApplicationDetail }>(response)).application;
}

async function tailor(id: string): Promise<ResumeVersionRecord> {
  const response = await handleTailorApplication(
    id,
    jsonRequest(`/api/applications/${id}/tailor`, "POST"),
    deps,
  );
  expect(response.status).toBe(201);
  return (await readJson<{ version: ResumeVersionRecord }>(response)).version;
}

async function createManual(
  id: string,
  tailoredResume: AssembledResume,
): Promise<ResumeVersionRecord> {
  const response = await handleCreateManualVersion(
    id,
    jsonRequest(`/api/applications/${id}/versions`, "POST", { tailoredResume }),
    deps,
  );
  expect(response.status).toBe(201);
  return (await readJson<{ version: ResumeVersionRecord }>(response)).version;
}

function exportPdf(id: string, versionId: string, body?: unknown): Promise<Response> {
  return handleExportVersionPdf(
    id,
    versionId,
    jsonRequest(`/api/applications/${id}/versions/${versionId}/pdf`, "POST", body),
    deps,
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Profile                                  */
/* -------------------------------------------------------------------------- */

describe("/api/profile", () => {
  it("auto-seeds the demo profile on first GET", async () => {
    const response = await handleGetProfile(deps);
    expect(response.status).toBe(200);
    expectNoStore(response);
    const { profile } = await readJson<{ profile: MasterProfile }>(response);
    expect(profile).toEqual(loadDemoProfile());
  });

  it("persists valid profile updates via PUT", async () => {
    const updated = { ...loadDemoProfile(), headline: "Software Engineering Student" };
    const response = await handlePutProfile(jsonRequest("/api/profile", "PUT", updated), deps);
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect((await repo.getProfile()).headline).toBe("Software Engineering Student");
  });

  it("rejects invalid profiles with 400 and validation details", async () => {
    const invalid = { ...loadDemoProfile(), email: "not-an-email", fullName: "" };
    const response = await handlePutProfile(jsonRequest("/api/profile", "PUT", invalid), deps);
    expect(response.status).toBe(400);
    expectNoStore(response);
    const body = await readJson<{ error: string; details: Array<{ path: string }> }>(response);
    expect(body.error).toBe("Validation failed");
    expect(body.details.map((detail) => detail.path)).toEqual(
      expect.arrayContaining(["email", "fullName"]),
    );
  });

  it("rejects malformed JSON bodies with 400", async () => {
    const response = await handlePutProfile(rawRequest("/api/profile", "PUT", "{oops"), deps);
    expect(response.status).toBe(400);
    expectNoStore(response);
    expect(await readJson(response)).toEqual({ error: "Invalid JSON request body" });
  });

  it("restores the demo profile via POST /api/profile/reset", async () => {
    await repo.saveProfile({ ...loadDemoProfile(), headline: "Changed headline" });
    const response = await handleResetProfile(deps);
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(await repo.getProfile()).toEqual(loadDemoProfile());
  });
});

/* -------------------------------------------------------------------------- */
/*                                Applications                                */
/* -------------------------------------------------------------------------- */

describe("/api/applications", () => {
  it("creates an application and auto-analyzes it by default", async () => {
    const response = await handleCreateApplication(
      jsonRequest("/api/applications", "POST", sampleInput),
      deps,
    );
    expect(response.status).toBe(201);
    expectNoStore(response);
    const body = await readJson<{
      application: ApplicationDetail;
      truncatedJd: boolean;
      analysisError?: string;
    }>(response);
    expect(body.truncatedJd).toBe(false);
    expect(body.analysisError).toBeUndefined();
    expect(body.application.resumeVersions).toEqual([]);
    expect(body.application.extractedJd).not.toBeNull();
    expect(body.application.gapAnalysis).not.toBeNull();

    const gap = body.application.gapAnalysis!;
    expect(gap.matchedRequired).toEqual(expect.arrayContaining(["TypeScript", "React"]));
    expect(gap.missingRequired).toEqual(expect.arrayContaining(["Kubernetes", "GraphQL"]));
    expect(gap.workRightsWarning).not.toBeNull();
    expect(body.application.extractedJd!.workRights.graduationYearHint).toBeDefined();

    const stored = await repo.getApplicationById(body.application.id);
    expect(stored?.gapAnalysis).toEqual(gap);
  });

  it("skips analysis when autoAnalyze is false", async () => {
    const app = await createApp({ autoAnalyze: false });
    expect(app.extractedJd).toBeNull();
    expect(app.gapAnalysis).toBeNull();
  });

  it.each(["", "   "])("normalises a blank jobUrl %j to null", async (jobUrl) => {
    const response = await handleCreateApplication(
      jsonRequest("/api/applications", "POST", { ...sampleInput, jobUrl, autoAnalyze: false }),
      deps,
    );
    expect(response.status).toBe(201);
    const body = await readJson<{ application: ApplicationDetail }>(response);
    expect(body.application.jobUrl).toBeNull();
  });

  it.each(["\n", "\t"])("rejects a control-character jobUrl %j with 400", async (jobUrl) => {
    const response = await handleCreateApplication(
      jsonRequest("/api/applications", "POST", { ...sampleInput, jobUrl, autoAnalyze: false }),
      deps,
    );
    expect(response.status).toBe(400);
    const body = await readJson<{ error: string }>(response);
    expect(body.error).toBe("Validation failed");
    expect((await repo.listApplications()).length).toBe(0);
  });

  it("keeps the application and reports analysisError when the provider fails", async () => {
    const response = await handleCreateApplication(
      jsonRequest("/api/applications", "POST", sampleInput),
      { ...deps, llmProvider: new FailingLlmProvider() },
    );
    expect(response.status).toBe(201);
    const body = await readJson<{ application: ApplicationDetail; analysisError: string }>(
      response,
    );
    expect(body.analysisError).toMatch(/invalid output/);
    expect(body.application.jdText).toBe(sampleInput.jdText.trim());
    expect(body.application.extractedJd).toBeNull();
    expect(await repo.getApplicationById(body.application.id)).not.toBeNull();
  });

  it("keeps the application when the provider is misconfigured", async () => {
    const response = await handleCreateApplication(
      jsonRequest("/api/applications", "POST", sampleInput),
      {
        repo,
        resolveLlmProvider: () => {
          throw new LlmConfigurationError("GEMINI_API_KEY is required");
        },
      },
    );
    expect(response.status).toBe(201);
    const body = await readJson<{ analysisError: string }>(response);
    expect(body.analysisError).toMatch(/GEMINI_API_KEY/);
  });

  it.each([
    ["invalid jobUrl", { jobUrl: "not-a-url" }],
    ["javascript: jobUrl", { jobUrl: "javascript:alert(1)" }],
    ["empty jdText", { jdText: "   " }],
    ["missing company", { company: "" }],
    ["non-boolean autoAnalyze", { autoAnalyze: "yes" }],
  ])("rejects %s with 400", async (_label, overrides) => {
    const response = await handleCreateApplication(
      jsonRequest("/api/applications", "POST", { ...sampleInput, ...overrides }),
      deps,
    );
    expect(response.status).toBe(400);
    expectNoStore(response);
    const body = await readJson<{ error: string; details: unknown[] }>(response);
    expect(body.error).toBe("Validation failed");
    expect(body.details.length).toBeGreaterThan(0);
    expect((await repo.listApplications()).length).toBe(0);
  });

  it("rejects malformed and missing JSON bodies with 400", async () => {
    for (const body of ["{not json", "", undefined]) {
      const response = await handleCreateApplication(
        rawRequest("/api/applications", "POST", body),
        deps,
      );
      expect(response.status).toBe(400);
      expectNoStore(response);
      expect(await readJson(response)).toEqual({ error: "Invalid JSON request body" });
    }
  });

  it("lists applications, filters by status and rejects invalid status", async () => {
    const first = await createApp({ company: "Northwind Labs", autoAnalyze: false });
    await createApp({ company: "Contoso Analytics", autoAnalyze: false });
    await repo.updateApplication(first.id, { status: "Interview" });

    const all = await handleListApplications(new Request(`${BASE_URL}/api/applications`), deps);
    expect(all.status).toBe(200);
    expectNoStore(all);
    const allBody = await readJson<{ applications: ApplicationSummary[]; llmProvider: string }>(
      all,
    );
    expect(allBody.applications).toHaveLength(2);
    expect(allBody.llmProvider).toBe("mock");

    const filtered = await handleListApplications(
      new Request(`${BASE_URL}/api/applications?status=Interview`),
      deps,
    );
    const filteredBody = await readJson<{ applications: ApplicationSummary[] }>(filtered);
    expect(filteredBody.applications.map((app) => app.id)).toEqual([first.id]);

    const invalid = await handleListApplications(
      new Request(`${BASE_URL}/api/applications?status=Bogus`),
      deps,
    );
    expect(invalid.status).toBe(400);
    expectNoStore(invalid);
  });

  it("still lists applications when the provider is misconfigured", async () => {
    const response = await handleListApplications(new Request(`${BASE_URL}/api/applications`), {
      repo,
      resolveLlmProvider: () => {
        throw new LlmConfigurationError("missing key");
      },
    });
    expect(response.status).toBe(200);
    const body = await readJson<{ providerConfigured: boolean }>(response);
    expect(body.providerConfigured).toBe(false);
  });
});

describe("/api/applications/[id]", () => {
  it("returns the full application detail and 404 for unknown ids", async () => {
    const app = await createApp();
    await tailor(app.id);

    const response = await handleGetApplication(app.id, deps);
    expect(response.status).toBe(200);
    expectNoStore(response);
    const { application } = await readJson<{ application: ApplicationDetail }>(response);
    expect(application.id).toBe(app.id);
    expect(application.resumeVersions).toHaveLength(1);

    const missing = await handleGetApplication("does-not-exist", deps);
    expect(missing.status).toBe(404);
    expectNoStore(missing);
  });

  it("patches status, notes and appliedAt", async () => {
    const app = await createApp({ autoAnalyze: false });
    const response = await handlePatchApplication(
      app.id,
      jsonRequest(`/api/applications/${app.id}`, "PATCH", {
        status: "Applied",
        notes: "Referred by a mentor.",
        appliedAt: "2026-03-02",
      }),
      deps,
    );
    expect(response.status).toBe(200);
    expectNoStore(response);
    const { application } = await readJson<{ application: ApplicationDetail }>(response);
    expect(application.status).toBe("Applied");
    expect(application.notes).toBe("Referred by a mentor.");
    expect(application.appliedAt).toBe("2026-03-02");
    expect(application.resumeVersions).toEqual([]);

    const cleared = await handlePatchApplication(
      app.id,
      jsonRequest(`/api/applications/${app.id}`, "PATCH", { appliedAt: null }),
      deps,
    );
    expect(
      (await readJson<{ application: ApplicationDetail }>(cleared)).application.appliedAt,
    ).toBe(null);
  });

  it("rejects empty and unknown-field patches with 400, unknown ids with 404", async () => {
    const app = await createApp({ autoAnalyze: false });
    const empty = await handlePatchApplication(
      app.id,
      jsonRequest(`/api/applications/${app.id}`, "PATCH", {}),
      deps,
    );
    expect(empty.status).toBe(400);
    expectNoStore(empty);

    const unknownField = await handlePatchApplication(
      app.id,
      jsonRequest(`/api/applications/${app.id}`, "PATCH", { id: "other" }),
      deps,
    );
    expect(unknownField.status).toBe(400);

    const missing = await handlePatchApplication(
      "missing",
      jsonRequest("/api/applications/missing", "PATCH", { status: "Offer" }),
      deps,
    );
    expect(missing.status).toBe(404);
  });

  it("deletes the application with its versions", async () => {
    const app = await createApp();
    const version = await tailor(app.id);

    const response = await handleDeleteApplication(app.id, deps);
    expect(response.status).toBe(200);
    expectNoStore(response);
    expect(await readJson(response)).toEqual({ deleted: true, id: app.id });

    expect((await handleGetApplication(app.id, deps)).status).toBe(404);
    expect((await handleDeleteApplication(app.id, deps)).status).toBe(404);
    expect(await repo.getResumeVersionById(version.id)).toBeNull();
  });
});

/* -------------------------------------------------------------------------- */
/*                            Analysis and tailoring                          */
/* -------------------------------------------------------------------------- */

describe("/api/applications/[id]/analyze", () => {
  it("re-runs extraction and gap analysis on the stored JD", async () => {
    const app = await createApp({ autoAnalyze: false });
    const response = await handleAnalyzeApplication(app.id, deps);
    expect(response.status).toBe(200);
    expectNoStore(response);
    const body = await readJson<{ application: ApplicationDetail; truncatedJd: boolean }>(response);
    expect(body.truncatedJd).toBe(false);
    expect(body.application.extractedJd?.company).toBe(SAMPLE_APPLICATION_JD.company);
    expect(body.application.gapAnalysis?.coverageScore).toBeGreaterThan(0);
    expect((await repo.getApplicationById(app.id))?.gapAnalysis).toEqual(
      body.application.gapAnalysis,
    );
  });

  it("reports truncatedJd for job descriptions over 15,000 characters", async () => {
    const filler = "\nWe value curiosity, kindness and clear written communication.".repeat(300);
    const app = await createApp({ jdText: `${SAMPLE_APPLICATION_JD.jdText}${filler}` });
    expect(app.jdText.length).toBeGreaterThan(15_000);

    const response = await handleAnalyzeApplication(app.id, deps);
    expect(response.status).toBe(200);
    expect((await readJson<{ truncatedJd: boolean }>(response)).truncatedJd).toBe(true);
  });

  it("returns 404 for unknown applications", async () => {
    expect((await handleAnalyzeApplication("missing", deps)).status).toBe(404);
  });

  it("maps LlmConfigurationError to 503 and LlmProviderError to 502", async () => {
    const app = await createApp({ autoAnalyze: false });

    const misconfigured = await handleAnalyzeApplication(app.id, {
      repo,
      resolveLlmProvider: () => {
        throw new LlmConfigurationError("GEMINI_API_KEY is required when LLM_PROVIDER=gemini.");
      },
    });
    expect(misconfigured.status).toBe(503);
    expectNoStore(misconfigured);
    expect((await readJson<{ error: string }>(misconfigured)).error).toMatch(/GEMINI_API_KEY/);

    const failing = await handleAnalyzeApplication(app.id, {
      repo,
      llmProvider: new FailingLlmProvider(),
    });
    expect(failing.status).toBe(502);
    expectNoStore(failing);
  });

  it("never leaks internal error details for unexpected failures", async () => {
    const app = await createApp({ autoAnalyze: false });
    const provider: LlmProvider = {
      name: "broken",
      extractJd: () => Promise.reject(new Error("ENOENT: C:\\secret\\path\\file.db")),
      tailorResume: () => Promise.reject(new Error("unused")),
    };
    const response = await handleAnalyzeApplication(app.id, { repo, llmProvider: provider });
    expect(response.status).toBe(500);
    expect(await readJson(response)).toEqual({ error: "Internal server error" });
  });
});

describe("/api/applications/[id]/tailor", () => {
  it("auto-analyzes when needed and creates grounded, numbered versions", async () => {
    const app = await createApp({ autoAnalyze: false });

    const first = await handleTailorApplication(
      app.id,
      jsonRequest(`/api/applications/${app.id}/tailor`, "POST", { layoutDensity: "compact" }),
      deps,
    );
    expect(first.status).toBe(201);
    expectNoStore(first);
    const firstBody = await readJson<{
      version: ResumeVersionRecord;
      application: ApplicationDetail;
    }>(first);
    expect(firstBody.version.versionNumber).toBe(1);
    expect(firstBody.version.layoutDensity).toBe("compact");
    expect(firstBody.version.pageCount).toBeNull();
    expect(firstBody.version.groundingReport.passed).toBe(true);
    expect(firstBody.version.groundingReport.errorCount).toBe(0);
    expect(firstBody.application.extractedJd).not.toBeNull();
    expect(firstBody.application.gapAnalysis).not.toBeNull();

    const second = await tailor(app.id);
    expect(second.versionNumber).toBe(2);
    expect(second.layoutDensity).toBe("normal");
    expect(second.groundingReport.passed).toBe(true);
    expect(second.groundingReport.errorCount).toBe(0);
    expect((await repo.getApplicationById(app.id))?.resumeVersions).toHaveLength(2);
  });

  it("rejects invalid density with 400 and unknown applications with 404", async () => {
    const app = await createApp({ autoAnalyze: false });
    const invalid = await handleTailorApplication(
      app.id,
      jsonRequest(`/api/applications/${app.id}/tailor`, "POST", { layoutDensity: "huge" }),
      deps,
    );
    expect(invalid.status).toBe(400);
    const missing = await handleTailorApplication(
      "missing",
      jsonRequest("/api/applications/missing/tailor", "POST"),
      deps,
    );
    expect(missing.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */
/*                               Manual versions                              */
/* -------------------------------------------------------------------------- */

describe("/api/applications/[id]/versions", () => {
  it("flags an unverified skill added during manual editing", async () => {
    const app = await createApp();
    const v1 = await tailor(app.id);
    const edited = structuredClone(v1.tailoredResume);
    edited.skills[0]!.items.push("Kubernetes");

    const v2 = await createManual(app.id, edited);
    expect(v2.versionNumber).toBe(2);
    expect(v2.groundingReport.passed).toBe(false);
    expect(v2.groundingReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: "UNKNOWN_SKILL", severity: "error", token: "Kubernetes" }),
      ]),
    );
  });

  it("warns about an altered metric in a bullet", async () => {
    const app = await createApp();
    const v1 = await tailor(app.id);
    const edited = structuredClone(v1.tailoredResume);
    const bullet = edited.experience
      .flatMap((entry) => entry.bullets)
      .find((item) => item.sourceBulletId === "exp-1-b2");
    expect(bullet).toBeDefined();
    bullet!.tailoredText = bullet!.tailoredText.replace("63%", "99%");

    const v2 = await createManual(app.id, edited);
    expect(v2.groundingReport.passed).toBe(true);
    expect(v2.groundingReport.issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "UNVERIFIED_NUMBER",
          severity: "warning",
          token: "99%",
          sourceBulletId: "exp-1-b2",
        }),
      ]),
    );
  });

  it("validates the body and returns 404 for unknown applications", async () => {
    const app = await createApp();
    const invalid = await handleCreateManualVersion(
      app.id,
      jsonRequest(`/api/applications/${app.id}/versions`, "POST", { tailoredResume: {} }),
      deps,
    );
    expect(invalid.status).toBe(400);

    const v1 = await tailor(app.id);
    const missing = await handleCreateManualVersion(
      "missing",
      jsonRequest("/api/applications/missing/versions", "POST", {
        tailoredResume: v1.tailoredResume,
      }),
      deps,
    );
    expect(missing.status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */
/*                                   Preview                                  */
/* -------------------------------------------------------------------------- */

describe("/api/applications/[id]/versions/[versionId]/preview", () => {
  function preview(id: string, versionId: string, query = ""): Promise<Response> {
    return handlePreviewVersion(
      id,
      versionId,
      new Request(`${BASE_URL}/api/applications/${id}/versions/${versionId}/preview${query}`),
      deps,
    );
  }

  it("returns sandboxed HTML with strict security headers", async () => {
    const app = await createApp();
    const version = await tailor(app.id);
    const response = await preview(app.id, version.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("text/html; charset=utf-8");
    expectNoStore(response);
    expect(response.headers.get("content-security-policy")).toBe(
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    expect(PREVIEW_CSP_HEADER).toBe(response.headers.get("content-security-policy"));
    const html = await response.text();
    expect(html).toContain('data-density="normal"');
    expect(html).toContain(version.tailoredResume.fullName);
  });

  it("escapes HTML special characters in resume content", async () => {
    const app = await createApp();
    const v1 = await tailor(app.id);
    const edited = structuredClone(v1.tailoredResume);
    edited.summary = 'Builds <script>alert("x")</script> & <b>bold</b> tools';
    const v2 = await createManual(app.id, edited);

    const html = await (await preview(app.id, v2.id)).text();
    expect(html).not.toContain("<script>alert");
    expect(html).not.toContain("<b>bold</b>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("&amp; &lt;b&gt;bold&lt;/b&gt;");
  });

  it("respects ?density=compact and rejects invalid densities", async () => {
    const app = await createApp();
    const version = await tailor(app.id);
    const compact = await preview(app.id, version.id, "?density=compact");
    expect(compact.status).toBe(200);
    expect(await compact.text()).toContain('data-density="compact"');

    const invalid = await preview(app.id, version.id, "?density=huge");
    expect(invalid.status).toBe(400);
    expectNoStore(invalid);
  });

  it("returns 404 for a version that belongs to another application", async () => {
    const appA = await createApp({ company: "Northwind Labs" });
    const appB = await createApp({ company: "Contoso Analytics" });
    const versionB = await tailor(appB.id);

    const response = await preview(appA.id, versionB.id);
    expect(response.status).toBe(404);
    expectNoStore(response);
    expect((await preview(appA.id, "missing-version")).status).toBe(404);
  });
});

/* -------------------------------------------------------------------------- */
/*                                  PDF export                                */
/* -------------------------------------------------------------------------- */

describe("/api/applications/[id]/versions/[versionId]/pdf", () => {
  it("blocks export when the version failed the grounding gate", async () => {
    const app = await createApp();
    const v1 = await tailor(app.id);
    const edited = structuredClone(v1.tailoredResume);
    edited.skills[0]!.items.push("Kubernetes");
    const v2 = await createManual(app.id, edited);

    const response = await exportPdf(app.id, v2.id);
    expect(response.status).toBe(422);
    expectNoStore(response);
    const body = await readJson<{ code: string; groundingReport: GroundingReport }>(response);
    expect(body.code).toBe("GROUNDING_FAILED");
    expect(body.groundingReport.passed).toBe(false);
    expect(renderer.calls).toHaveLength(0);
  });

  it("returns LAYOUT_OVERFLOW for multi-page renders and persists the page count", async () => {
    renderer.pageCount = 2;
    const app = await createApp();
    const version = await tailor(app.id);

    const response = await exportPdf(app.id, version.id);
    expect(response.status).toBe(422);
    expectNoStore(response);
    const body = await readJson<{ code: string; layout: { pageCount: number }; error: string }>(
      response,
    );
    expect(body.code).toBe("LAYOUT_OVERFLOW");
    expect(body.layout.pageCount).toBe(2);
    expect(body.error).toMatch(/2 pages/);
    expect((await repo.getResumeVersionById(version.id))?.pageCount).toBe(2);
  });

  it("streams a one-page PDF with a sanitized filename and layout headers", async () => {
    const app = await createApp();
    const version = await tailor(app.id);

    const response = await exportPdf(app.id, version.id);
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expectNoStore(response);
    expect(response.headers.get("x-resume-page-count")).toBe("1");
    expect(response.headers.get("x-resume-density")).toBe("normal");

    const disposition = response.headers.get("content-disposition") ?? "";
    const match = /^attachment; filename="([a-z0-9-]+\.pdf)"$/.exec(disposition);
    expect(match).not.toBeNull();
    expect(match![1]).toBe(
      "alex-chen-harbourline-cloud-systems-software-engineering-intern-full-stack-ai-v1.pdf",
    );

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes.slice(0, 8))).toBe("%PDF-1.4");
    const stored = await repo.getResumeVersionById(version.id);
    expect(stored?.pageCount).toBe(1);
  });

  it("uses the requested density and records it on the version", async () => {
    const app = await createApp();
    const version = await tailor(app.id);
    const response = await exportPdf(app.id, version.id, { density: "compact" });
    expect(response.status).toBe(200);
    expect(response.headers.get("x-resume-density")).toBe("compact");
    expect(renderer.calls[0]?.density).toBe("compact");
    expect(renderer.calls[0]?.html).toContain('data-density="compact"');
    expect((await repo.getResumeVersionById(version.id))?.layoutDensity).toBe("compact");
  });

  it("exports multi-page PDFs when allowOverflow is true", async () => {
    renderer.pageCount = 2;
    const app = await createApp();
    const version = await tailor(app.id);
    const response = await exportPdf(app.id, version.id, { allowOverflow: true });
    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("x-resume-page-count")).toBe("2");
  });

  it("rejects invalid bodies with 400", async () => {
    const app = await createApp();
    const version = await tailor(app.id);
    expect((await exportPdf(app.id, version.id, { density: "huge" })).status).toBe(400);
    expect((await exportPdf(app.id, version.id, { unexpected: true })).status).toBe(400);
  });

  it("returns 404 for mismatched application and version ids", async () => {
    const appA = await createApp({ company: "Northwind Labs" });
    const appB = await createApp({ company: "Contoso Analytics" });
    const versionB = await tailor(appB.id);

    const mismatched = await exportPdf(appA.id, versionB.id);
    expect(mismatched.status).toBe(404);
    expectNoStore(mismatched);
    expect((await exportPdf("missing", versionB.id)).status).toBe(404);
    expect(renderer.calls).toHaveLength(0);
  });
});

describe("sanitizePdfFilename", () => {
  it("produces safe ASCII slugs", () => {
    expect(sanitizePdfFilename(['Zoë "Q" Ng', "Acme/..\\Corp\r\n", "v1"])).toBe(
      "zoe-q-ng-acme-corp-v1.pdf",
    );
    expect(sanitizePdfFilename(["", "!!!", "日本"])).toBe("resume.pdf");
    const long = sanitizePdfFilename(["a".repeat(500)]);
    expect(long.length).toBeLessThanOrEqual(124);
    expect(long.endsWith(".pdf")).toBe(true);
  });
});

describe("safeExternalUrl", () => {
  it("accepts clean http(s) URLs", () => {
    expect(safeExternalUrl("https://example.com/jobs/1")).toBe("https://example.com/jobs/1");
    expect(safeExternalUrl("http://example.com/")).toBe("http://example.com/");
  });

  it.each([
    "https://example.com/\nfoo",
    "java\tscript:alert(1)",
    "javascript:alert(1)",
    "",
    null,
    undefined,
  ])("rejects %j", (value) => {
    expect(safeExternalUrl(value)).toBeNull();
  });
});
