import { NextResponse } from "next/server";
import { z } from "zod";
import demoProfileJson from "../../../fixtures/demo-profile.json";
import { analyzeGap } from "@/domain/gap-analysis";
import { runGroundingGate } from "@/domain/grounding-gate";
import { assembleResume } from "@/domain/resume-assembler";
import { renderResumeHtml } from "@/domain/resume-html";
import {
  ApplicationStatusSchema,
  AssembledResumeSchema,
  CreateApplicationInputSchema,
  hasControlChars,
  LayoutDensitySchema,
  MasterProfileSchema,
  UpdateApplicationInputSchema,
  type ApplicationDetail,
  type ExtractedJd,
  type GapAnalysis,
  type MasterProfile,
} from "@/domain/schemas";
import { getDefaultRepository } from "@/lib/db/client";
import { RecordNotFoundError, type AppRepository } from "@/lib/db/repository";
import { LlmConfigurationError, LlmProviderError } from "@/lib/llm/errors";
import { getLlmProvider, type LlmProvider } from "@/lib/llm/provider";
import { sanitizeJdText } from "@/lib/llm/sanitize";
import { PlaywrightPdfRenderer, renderResumePdf, type PdfRenderer } from "@/lib/pdf/playwright-pdf";
import {
  PREVIEW_CSP_HEADER,
  PRIVATE_NO_STORE_HEADERS,
  handleApiError,
  jsonResponse,
  parseJsonBody,
  parseOptionalJsonBody,
  sanitizePdfFilename,
} from "./http";

export interface ApiDependencies {
  repo?: AppRepository;
  llmProvider?: LlmProvider;
  pdfRenderer?: PdfRenderer;
  resolveLlmProvider?: () => LlmProvider;
}

/* -------------------------------------------------------------------------- */
/*                             Dependency resolution                          */
/* -------------------------------------------------------------------------- */

export function resolveRepo(deps?: ApiDependencies): AppRepository {
  return deps?.repo ?? getDefaultRepository();
}

export function resolveProvider(deps?: ApiDependencies): LlmProvider {
  if (deps?.llmProvider) return deps.llmProvider;
  return deps?.resolveLlmProvider ? deps.resolveLlmProvider() : getLlmProvider();
}

export function resolvePdfRenderer(deps?: ApiDependencies): PdfRenderer {
  return deps?.pdfRenderer ?? new PlaywrightPdfRenderer();
}

export interface ActiveProviderInfo {
  name: string;
  providerConfigured: boolean;
}

/** Never throws: a misconfigured provider still reports its configured name. */
export function getActiveProviderName(deps?: ApiDependencies): ActiveProviderInfo {
  try {
    return { name: resolveProvider(deps).name, providerConfigured: true };
  } catch {
    const fallback = process.env.LLM_PROVIDER?.trim().toLowerCase() || "mock";
    return { name: fallback.slice(0, 50), providerConfigured: false };
  }
}

async function withErrors(task: () => Promise<Response>): Promise<Response> {
  try {
    return await task();
  } catch (error) {
    return handleApiError(error);
  }
}

async function requireApplication(repo: AppRepository, id: string): Promise<ApplicationDetail> {
  const application = await repo.getApplicationById(id);
  if (!application) throw new RecordNotFoundError("applications", id);
  return application;
}

interface AnalysisResult {
  extractedJd: ExtractedJd;
  gapAnalysis: GapAnalysis;
}

async function runAnalysis(
  repo: AppRepository,
  provider: LlmProvider,
  profile: MasterProfile,
  application: { id: string; jdText: string; company: string; roleTitle: string },
): Promise<AnalysisResult> {
  const extractedJd = await provider.extractJd(application.jdText, {
    company: application.company,
    roleTitle: application.roleTitle,
  });
  const gapAnalysis = analyzeGap(profile, extractedJd);
  const updated = await repo.updateApplication(application.id, { extractedJd, gapAnalysis });
  if (!updated) throw new RecordNotFoundError("applications", application.id);
  return { extractedJd, gapAnalysis };
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/* -------------------------------------------------------------------------- */
/*                                   Profile                                  */
/* -------------------------------------------------------------------------- */

export function handleGetProfile(deps?: ApiDependencies): Promise<Response> {
  return withErrors(async () => {
    const profile = await resolveRepo(deps).getProfile();
    return jsonResponse({ profile });
  });
}

export function handlePutProfile(request: Request, deps?: ApiDependencies): Promise<Response> {
  return withErrors(async () => {
    const body = await parseJsonBody(request);
    const input = MasterProfileSchema.parse(body);
    const profile = await resolveRepo(deps).saveProfile(input);
    return jsonResponse({ profile });
  });
}

export function handleResetProfile(deps?: ApiDependencies): Promise<Response> {
  return withErrors(async () => {
    const demo = MasterProfileSchema.parse(structuredClone(demoProfileJson));
    const profile = await resolveRepo(deps).saveProfile(demo);
    return jsonResponse({ profile });
  });
}

/* -------------------------------------------------------------------------- */
/*                                Applications                                */
/* -------------------------------------------------------------------------- */

export function handleListApplications(
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const statusParam = new URL(request.url).searchParams.get("status");
    const status =
      statusParam !== null && statusParam.trim() !== ""
        ? ApplicationStatusSchema.parse(statusParam.trim())
        : undefined;
    const applications = await resolveRepo(deps).listApplications(status);
    const provider = getActiveProviderName(deps);
    return jsonResponse({
      applications,
      llmProvider: provider.name,
      providerConfigured: provider.providerConfigured,
    });
  });
}

const AutoAnalyzeSchema = z.object({ autoAnalyze: z.boolean().optional() });

export function handleCreateApplication(
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const body = await parseJsonBody(request);
    const raw: Record<string, unknown> = isPlainObject(body) ? { ...body } : {};
    const { autoAnalyze } = AutoAnalyzeSchema.parse({ autoAnalyze: raw.autoAnalyze });
    delete raw.autoAnalyze;
    if (
      typeof raw.jobUrl === "string" &&
      !hasControlChars(raw.jobUrl) &&
      raw.jobUrl.trim() === ""
    ) {
      raw.jobUrl = null;
    }
    const input = CreateApplicationInputSchema.parse(isPlainObject(body) ? raw : body);

    const repo = resolveRepo(deps);
    const created = await repo.createApplication(input);
    const truncatedJd = sanitizeJdText(created.jdText).truncated;

    let analysisError: string | undefined;
    if (autoAnalyze !== false) {
      try {
        const profile = await repo.getProfile();
        await runAnalysis(repo, resolveProvider(deps), profile, created);
      } catch (error) {
        if (error instanceof LlmConfigurationError || error instanceof LlmProviderError) {
          analysisError =
            error.message.trim() !== "" ? error.message : "Job description analysis failed";
        } else {
          analysisError = "Job description analysis failed";
        }
      }
    }

    const application = await requireApplication(repo, created.id);
    return jsonResponse(
      { application, truncatedJd, ...(analysisError ? { analysisError } : {}) },
      { status: 201 },
    );
  });
}

export function handleGetApplication(id: string, deps?: ApiDependencies): Promise<Response> {
  return withErrors(async () => {
    const application = await requireApplication(resolveRepo(deps), id);
    return jsonResponse({ application });
  });
}

export function handlePatchApplication(
  id: string,
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const body = await parseJsonBody(request);
    const patch = UpdateApplicationInputSchema.parse(body);
    const repo = resolveRepo(deps);
    const updated = await repo.updateApplication(id, patch);
    if (!updated) throw new RecordNotFoundError("applications", id);
    const application = await requireApplication(repo, id);
    return jsonResponse({ application });
  });
}

export function handleDeleteApplication(id: string, deps?: ApiDependencies): Promise<Response> {
  return withErrors(async () => {
    const deleted = await resolveRepo(deps).deleteApplication(id);
    if (!deleted) throw new RecordNotFoundError("applications", id);
    return jsonResponse({ deleted: true, id });
  });
}

/* -------------------------------------------------------------------------- */
/*                            Analysis and tailoring                          */
/* -------------------------------------------------------------------------- */

export function handleAnalyzeApplication(id: string, deps?: ApiDependencies): Promise<Response> {
  return withErrors(async () => {
    const repo = resolveRepo(deps);
    const app = await requireApplication(repo, id);
    const profile = await repo.getProfile();
    await runAnalysis(repo, resolveProvider(deps), profile, app);
    const application = await requireApplication(repo, id);
    return jsonResponse({ application, truncatedJd: sanitizeJdText(app.jdText).truncated });
  });
}

const TailorRequestSchema = z
  .object({ layoutDensity: LayoutDensitySchema.optional().default("normal") })
  .strict();

export function handleTailorApplication(
  id: string,
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const { layoutDensity } = TailorRequestSchema.parse(await parseOptionalJsonBody(request));
    const repo = resolveRepo(deps);
    const app = await requireApplication(repo, id);
    const profile = await repo.getProfile();
    const provider = resolveProvider(deps);

    let extractedJd = app.extractedJd;
    let gapAnalysis = app.gapAnalysis;
    if (extractedJd === null || gapAnalysis === null) {
      ({ extractedJd, gapAnalysis } = await runAnalysis(repo, provider, profile, app));
    }

    const selection = await provider.tailorResume(profile, extractedJd, gapAnalysis);
    const { resume, issues } = assembleResume(profile, selection);
    const groundingReport = runGroundingGate(profile, resume, issues);
    const version = await repo.createResumeVersion({
      applicationId: id,
      tailoredResume: resume,
      groundingReport,
      layoutDensity,
      pageCount: null,
    });
    const application = await requireApplication(repo, id);
    return jsonResponse({ version, application }, { status: 201 });
  });
}

const ManualVersionRequestSchema = z.object({
  tailoredResume: AssembledResumeSchema,
  layoutDensity: LayoutDensitySchema.optional().default("normal"),
});

export function handleCreateManualVersion(
  id: string,
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const repo = resolveRepo(deps);
    await requireApplication(repo, id);
    const body = ManualVersionRequestSchema.parse(await parseJsonBody(request));
    const profile = await repo.getProfile();
    const groundingReport = runGroundingGate(profile, body.tailoredResume);
    const version = await repo.createResumeVersion({
      applicationId: id,
      tailoredResume: body.tailoredResume,
      groundingReport,
      layoutDensity: body.layoutDensity,
      pageCount: null,
    });
    const application = await requireApplication(repo, id);
    return jsonResponse({ version, application }, { status: 201 });
  });
}

/* -------------------------------------------------------------------------- */
/*                               Preview and PDF                              */
/* -------------------------------------------------------------------------- */

export function handlePreviewVersion(
  id: string,
  versionId: string,
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const densityParam = new URL(request.url).searchParams.get("density");
    const requestedDensity =
      densityParam !== null && densityParam.trim() !== ""
        ? LayoutDensitySchema.parse(densityParam.trim())
        : undefined;

    const version = await resolveRepo(deps).getResumeVersionById(versionId);
    if (!version || version.applicationId !== id) {
      throw new RecordNotFoundError("resume_versions", versionId);
    }

    const html = renderResumeHtml(version.tailoredResume, {
      density: requestedDensity ?? version.layoutDensity,
    });
    return new NextResponse(html, {
      status: 200,
      headers: {
        "Content-Type": "text/html; charset=utf-8",
        ...PRIVATE_NO_STORE_HEADERS,
        "Content-Security-Policy": PREVIEW_CSP_HEADER,
      },
    });
  });
}

const PdfExportRequestSchema = z
  .object({
    density: LayoutDensitySchema.optional(),
    allowOverflow: z.boolean().optional().default(false),
  })
  .strict();

export function handleExportVersionPdf(
  id: string,
  versionId: string,
  request: Request,
  deps?: ApiDependencies,
): Promise<Response> {
  return withErrors(async () => {
    const body = PdfExportRequestSchema.parse(await parseOptionalJsonBody(request));
    const repo = resolveRepo(deps);
    const app = await repo.getApplicationById(id);
    if (!app) throw new RecordNotFoundError("applications", id);
    const version = await repo.getResumeVersionById(versionId);
    if (!version || version.applicationId !== id) {
      throw new RecordNotFoundError("resume_versions", versionId);
    }

    const report = version.groundingReport;
    if (!report.passed || report.errorCount > 0) {
      return jsonResponse(
        {
          code: "GROUNDING_FAILED",
          groundingReport: report,
          error: "Resolve grounding errors before exporting PDF.",
        },
        { status: 422 },
      );
    }

    const density = body.density ?? version.layoutDensity;
    const { pdfBytes, layout } = await renderResumePdf(version.tailoredResume, {
      density,
      renderer: resolvePdfRenderer(deps),
    });
    await repo.updateResumeVersionLayout(versionId, layout.pageCount, layout.density);

    if (!layout.fitsOnePage && !body.allowOverflow) {
      return jsonResponse(
        {
          code: "LAYOUT_OVERFLOW",
          layout,
          error: `Resume rendered to ${layout.pageCount} pages (${layout.density} density). Switch to compact density or trim bullets to fit 1 page, or explicitly export anyway.`,
        },
        { status: 422 },
      );
    }

    const filename = sanitizePdfFilename([
      version.tailoredResume.fullName,
      app.company,
      app.roleTitle,
      `v${version.versionNumber}`,
    ]);
    return new NextResponse(Buffer.from(pdfBytes), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "X-Resume-Page-Count": String(layout.pageCount),
        "X-Resume-Density": layout.density,
        ...PRIVATE_NO_STORE_HEADERS,
      },
    });
  });
}
