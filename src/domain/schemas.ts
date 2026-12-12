import { z } from "zod";

/* -------------------------------------------------------------------------- */
/*                               Text primitives                              */
/* -------------------------------------------------------------------------- */

/** True when the string contains any ASCII control character (0x00-0x1f, 0x7f). */
export function hasControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

/**
 * True when the string contains a control character that is not allowed in
 * multiline text. Tab (0x09), line feed (0x0a) and carriage return (0x0d) are allowed.
 */
export function hasDisallowedMultilineControlChars(value: string): boolean {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code === 0x09 || code === 0x0a || code === 0x0d) continue;
    if (code <= 0x1f || code === 0x7f) return true;
  }
  return false;
}

const CONTROL_CHARS_MESSAGE = "Must not contain control characters";

/**
 * Single-line text. Control characters (including CR, LF, TAB and NUL) are
 * rejected on the raw input before trimming, so they cannot be silently removed.
 */
export const CleanSingleLineTextSchema = z
  .string()
  .refine((value) => !hasControlChars(value), { message: CONTROL_CHARS_MESSAGE })
  .trim();
export type CleanSingleLineText = z.infer<typeof CleanSingleLineTextSchema>;

/** Required single-line text with an optional maximum length. */
export function nonEmptySingleLine(maxLength?: number) {
  const base = CleanSingleLineTextSchema.min(1, { message: "Must not be empty" });
  return maxLength === undefined
    ? base
    : base.max(maxLength, { message: `Must be at most ${maxLength} characters` });
}

export const CleanNonEmptySingleLineTextSchema = nonEmptySingleLine();
export type CleanNonEmptySingleLineText = z.infer<typeof CleanNonEmptySingleLineTextSchema>;

/**
 * Multiline text. Allows TAB, LF and CR; rejects NUL and every other control
 * character on the raw input before trimming.
 */
export const CleanMultilineTextSchema = z
  .string()
  .refine((value) => !hasDisallowedMultilineControlChars(value), {
    message: CONTROL_CHARS_MESSAGE,
  })
  .trim();
export type CleanMultilineText = z.infer<typeof CleanMultilineTextSchema>;

const NonEmptyMultilineTextSchema = CleanMultilineTextSchema.min(1, {
  message: "Must not be empty",
});

function isHttpUrl(value: string): boolean {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:";
  } catch {
    return false;
  }
}

/**
 * An absolute http(s) URL. Control characters are rejected on the raw input
 * before trimming and before parsing, because the WHATWG URL parser silently
 * strips TAB, CR and LF.
 */
export const SafeHttpUrlSchema = z
  .string()
  .refine((value) => !hasControlChars(value), {
    message: "URL must not contain control characters",
  })
  .trim()
  .min(1, { message: "URL must not be empty" })
  .refine((value) => isHttpUrl(value), { message: "URL must be an absolute http(s) URL" });
export type SafeHttpUrl = z.infer<typeof SafeHttpUrlSchema>;

const EmailSchema = nonEmptySingleLine(254).refine((value) => z.email().safeParse(value).success, {
  message: "Invalid email address",
});

/* -------------------------------------------------------------------------- */
/*                               Master profile                               */
/* -------------------------------------------------------------------------- */

export const ProfileLinkSchema = z.object({
  label: nonEmptySingleLine(),
  url: SafeHttpUrlSchema,
});
export type ProfileLink = z.infer<typeof ProfileLinkSchema>;

export const EducationEntrySchema = z.object({
  id: nonEmptySingleLine(),
  institution: nonEmptySingleLine(),
  degree: nonEmptySingleLine(),
  field: nonEmptySingleLine(),
  location: nonEmptySingleLine(),
  startDate: nonEmptySingleLine(),
  endDate: nonEmptySingleLine(),
  gpa: nonEmptySingleLine().optional(),
  highlights: z.array(nonEmptySingleLine()),
});
export type EducationEntry = z.infer<typeof EducationEntrySchema>;

export const BulletItemSchema = z.object({
  id: nonEmptySingleLine(),
  text: nonEmptySingleLine(),
  tags: z.array(nonEmptySingleLine()),
});
export type BulletItem = z.infer<typeof BulletItemSchema>;

export const ExperienceEntrySchema = z.object({
  id: nonEmptySingleLine(),
  company: nonEmptySingleLine(),
  role: nonEmptySingleLine(),
  location: nonEmptySingleLine(),
  startDate: nonEmptySingleLine(),
  endDate: nonEmptySingleLine(),
  bullets: z.array(BulletItemSchema).min(1),
});
export type ExperienceEntry = z.infer<typeof ExperienceEntrySchema>;

export const ProjectEntrySchema = z.object({
  id: nonEmptySingleLine(),
  name: nonEmptySingleLine(),
  subtitle: nonEmptySingleLine().optional(),
  url: SafeHttpUrlSchema.optional(),
  techStack: z.array(nonEmptySingleLine()),
  startDate: nonEmptySingleLine().optional(),
  endDate: nonEmptySingleLine().optional(),
  bullets: z.array(BulletItemSchema).min(1),
});
export type ProjectEntry = z.infer<typeof ProjectEntrySchema>;

export const SkillGroupSchema = z.object({
  category: nonEmptySingleLine(),
  items: z.array(nonEmptySingleLine()).min(1),
});
export type SkillGroup = z.infer<typeof SkillGroupSchema>;

function reportDuplicateIds(
  ctx: z.RefinementCtx,
  entries: ReadonlyArray<{ id: string }>,
  section: string,
  label: string,
): void {
  const seen = new Map<string, number>();
  entries.forEach((entry, index) => {
    const firstIndex = seen.get(entry.id);
    if (firstIndex !== undefined) {
      ctx.addIssue({
        code: "custom",
        path: [section, index, "id"],
        message: `Duplicate ${label} id "${entry.id}" (first used at ${section}[${firstIndex}])`,
      });
    } else {
      seen.set(entry.id, index);
    }
  });
}

export const MasterProfileSchema = z
  .object({
    id: nonEmptySingleLine(),
    fullName: nonEmptySingleLine(),
    headline: nonEmptySingleLine(),
    email: EmailSchema,
    phone: nonEmptySingleLine(),
    location: nonEmptySingleLine(),
    workRights: nonEmptySingleLine(),
    links: z.array(ProfileLinkSchema),
    summary: NonEmptyMultilineTextSchema,
    education: z.array(EducationEntrySchema),
    skills: z.array(SkillGroupSchema),
    skillAliases: z.record(nonEmptySingleLine(), z.array(nonEmptySingleLine())),
    experience: z.array(ExperienceEntrySchema),
    projects: z.array(ProjectEntrySchema),
  })
  .superRefine((profile, ctx) => {
    reportDuplicateIds(ctx, profile.education, "education", "education");
    reportDuplicateIds(ctx, profile.experience, "experience", "experience");
    reportDuplicateIds(ctx, profile.projects, "projects", "project");

    const seenBullets = new Map<string, string>();
    const sections = [
      ["experience", profile.experience],
      ["projects", profile.projects],
    ] as const;
    for (const [section, entries] of sections) {
      entries.forEach((entry, entryIndex) => {
        entry.bullets.forEach((bullet, bulletIndex) => {
          const location = `${section}[${entryIndex}].bullets[${bulletIndex}]`;
          const firstLocation = seenBullets.get(bullet.id);
          if (firstLocation !== undefined) {
            ctx.addIssue({
              code: "custom",
              path: [section, entryIndex, "bullets", bulletIndex, "id"],
              message: `Duplicate bullet id "${bullet.id}" at ${location} (first used at ${firstLocation}); bullet ids must be unique across experience and projects`,
            });
          } else {
            seenBullets.set(bullet.id, location);
          }
        });
      });
    }
  });
export type MasterProfile = z.infer<typeof MasterProfileSchema>;

/* -------------------------------------------------------------------------- */
/*                          Job description analysis                          */
/* -------------------------------------------------------------------------- */

export const WorkRightsStatusSchema = z.enum([
  "open",
  "citizen_or_pr",
  "citizen_only",
  "unspecified",
]);
export type WorkRightsStatus = z.infer<typeof WorkRightsStatusSchema>;

export const WorkRightsRequirementSchema = z.object({
  status: WorkRightsStatusSchema,
  summary: nonEmptySingleLine(),
  graduationYearHint: nonEmptySingleLine().optional(),
});
export type WorkRightsRequirement = z.infer<typeof WorkRightsRequirementSchema>;

export const RoleFocusSchema = z.enum(["frontend", "backend", "fullstack", "ai_ml", "general"]);
export type RoleFocus = z.infer<typeof RoleFocusSchema>;

export const ExtractedJdSchema = z.object({
  company: nonEmptySingleLine(),
  roleTitle: nonEmptySingleLine(),
  roleFocus: RoleFocusSchema,
  requiredSkills: z.array(nonEmptySingleLine()),
  niceToHaveSkills: z.array(nonEmptySingleLine()),
  responsibilities: z.array(nonEmptySingleLine()),
  workRights: WorkRightsRequirementSchema,
  keywords: z.array(nonEmptySingleLine()),
});
export type ExtractedJd = z.infer<typeof ExtractedJdSchema>;

const CoverageScoreSchema = z.number().finite().min(0).max(100);

export const GapAnalysisSchema = z.object({
  matchedRequired: z.array(nonEmptySingleLine()),
  missingRequired: z.array(nonEmptySingleLine()),
  matchedNiceToHave: z.array(nonEmptySingleLine()),
  missingNiceToHave: z.array(nonEmptySingleLine()),
  coverageScore: CoverageScoreSchema,
  workRightsWarning: nonEmptySingleLine().nullable(),
  tailoringRecommendations: z.array(nonEmptySingleLine()),
});
export type GapAnalysis = z.infer<typeof GapAnalysisSchema>;

/* -------------------------------------------------------------------------- */
/*                              Tailoring contracts                           */
/* -------------------------------------------------------------------------- */

export const TailoredBulletSelectionSchema = z.object({
  sourceBulletId: nonEmptySingleLine(),
  tailoredText: nonEmptySingleLine(),
});
export type TailoredBulletSelection = z.infer<typeof TailoredBulletSelectionSchema>;

const TailoredEntrySelectionSchema = z.object({
  sourceEntryId: nonEmptySingleLine(),
  bullets: z.array(TailoredBulletSelectionSchema),
});

/**
 * Model output contract. Deliberately excludes locked identity, company, date
 * and education fields: those are injected from the master profile.
 */
export const TailoredSelectionSchema = z.object({
  summary: NonEmptyMultilineTextSchema,
  selectedSkillGroups: z.array(SkillGroupSchema),
  selectedExperience: z.array(TailoredEntrySelectionSchema),
  selectedProjects: z.array(TailoredEntrySelectionSchema),
});
export type TailoredSelection = z.infer<typeof TailoredSelectionSchema>;

export const AssembledBulletSchema = z.object({
  sourceBulletId: nonEmptySingleLine(),
  originalText: nonEmptySingleLine(),
  tailoredText: nonEmptySingleLine(),
});
export type AssembledBullet = z.infer<typeof AssembledBulletSchema>;

export const AssembledExperienceSchema = z.object({
  sourceEntryId: nonEmptySingleLine(),
  company: nonEmptySingleLine(),
  role: nonEmptySingleLine(),
  location: nonEmptySingleLine(),
  startDate: nonEmptySingleLine(),
  endDate: nonEmptySingleLine(),
  bullets: z.array(AssembledBulletSchema),
});
export type AssembledExperience = z.infer<typeof AssembledExperienceSchema>;

export const AssembledProjectSchema = z.object({
  sourceEntryId: nonEmptySingleLine(),
  name: nonEmptySingleLine(),
  subtitle: nonEmptySingleLine().optional(),
  url: SafeHttpUrlSchema.optional(),
  techStack: z.array(nonEmptySingleLine()),
  startDate: nonEmptySingleLine().optional(),
  endDate: nonEmptySingleLine().optional(),
  bullets: z.array(AssembledBulletSchema),
});
export type AssembledProject = z.infer<typeof AssembledProjectSchema>;

export const AssembledResumeSchema = z.object({
  fullName: nonEmptySingleLine(),
  headline: nonEmptySingleLine(),
  email: EmailSchema,
  phone: nonEmptySingleLine(),
  location: nonEmptySingleLine(),
  links: z.array(ProfileLinkSchema),
  education: z.array(EducationEntrySchema),
  summary: NonEmptyMultilineTextSchema,
  skills: z.array(SkillGroupSchema),
  experience: z.array(AssembledExperienceSchema),
  projects: z.array(AssembledProjectSchema),
});
export type AssembledResume = z.infer<typeof AssembledResumeSchema>;

/* -------------------------------------------------------------------------- */
/*                                  Grounding                                 */
/* -------------------------------------------------------------------------- */

export const GroundingIssueSeveritySchema = z.enum(["error", "warning"]);
export type GroundingIssueSeverity = z.infer<typeof GroundingIssueSeveritySchema>;

export const GroundingIssueCodeSchema = z.enum([
  "UNKNOWN_SKILL",
  "UNVERIFIED_NUMBER",
  "INVALID_SOURCE_ID",
  "LOCKED_FIELD_MISMATCH",
  "EMPTY_CONTENT",
]);
export type GroundingIssueCode = z.infer<typeof GroundingIssueCodeSchema>;

export const GroundingIssueSchema = z.object({
  severity: GroundingIssueSeveritySchema,
  code: GroundingIssueCodeSchema,
  field: nonEmptySingleLine(),
  message: nonEmptySingleLine(),
  token: nonEmptySingleLine().optional(),
  sourceBulletId: nonEmptySingleLine().optional(),
});
export type GroundingIssue = z.infer<typeof GroundingIssueSchema>;

export const GroundingReportSchema = z
  .object({
    passed: z.boolean(),
    errorCount: z.number().int().min(0),
    warningCount: z.number().int().min(0),
    issues: z.array(GroundingIssueSchema),
  })
  .superRefine((report, ctx) => {
    const actualErrorCount = report.issues.filter((issue) => issue.severity === "error").length;
    const actualWarningCount = report.issues.filter((issue) => issue.severity === "warning").length;
    if (report.errorCount !== actualErrorCount) {
      ctx.addIssue({
        code: "custom",
        path: ["errorCount"],
        message: `errorCount (${report.errorCount}) does not match the number of error issues (${actualErrorCount})`,
      });
    }
    if (report.warningCount !== actualWarningCount) {
      ctx.addIssue({
        code: "custom",
        path: ["warningCount"],
        message: `warningCount (${report.warningCount}) does not match the number of warning issues (${actualWarningCount})`,
      });
    }
    const expectedPassed = actualErrorCount === 0;
    if (report.passed !== expectedPassed) {
      ctx.addIssue({
        code: "custom",
        path: ["passed"],
        message: `passed must be ${expectedPassed} when there ${actualErrorCount === 1 ? "is" : "are"} ${actualErrorCount} error issue${actualErrorCount === 1 ? "" : "s"}`,
      });
    }
  });
export type GroundingReport = z.infer<typeof GroundingReportSchema>;

/* -------------------------------------------------------------------------- */
/*                                   Layout                                   */
/* -------------------------------------------------------------------------- */

export const LayoutDensitySchema = z.enum(["normal", "compact"]);
export type LayoutDensity = z.infer<typeof LayoutDensitySchema>;

export const PageCountSchema = z.number().int().min(1);

export const LayoutCheckResultSchema = z
  .object({
    pageCount: PageCountSchema,
    fitsOnePage: z.boolean(),
    density: LayoutDensitySchema,
  })
  .superRefine((result, ctx) => {
    const expected = result.pageCount === 1;
    if (result.fitsOnePage !== expected) {
      ctx.addIssue({
        code: "custom",
        path: ["fitsOnePage"],
        message: `fitsOnePage must be ${expected} when pageCount is ${result.pageCount}`,
      });
    }
  });
export type LayoutCheckResult = z.infer<typeof LayoutCheckResultSchema>;

/* -------------------------------------------------------------------------- */
/*                                Applications                                */
/* -------------------------------------------------------------------------- */

export const ApplicationStatusSchema = z.enum([
  "Saved",
  "Applied",
  "OA",
  "Interview",
  "Offer",
  "Rejected",
]);
export type ApplicationStatus = z.infer<typeof ApplicationStatusSchema>;

const NonEmptyJdTextSchema = CleanMultilineTextSchema.refine((value) => value.length > 0, {
  message: "Job description text must not be empty",
});

export const CreateApplicationInputSchema = z.object({
  company: nonEmptySingleLine(),
  roleTitle: nonEmptySingleLine(),
  jobUrl: SafeHttpUrlSchema.nullable().optional(),
  jdText: NonEmptyJdTextSchema,
  status: ApplicationStatusSchema.optional().default("Saved"),
  notes: CleanMultilineTextSchema.optional().default(""),
});
export type CreateApplicationInput = z.input<typeof CreateApplicationInputSchema>;
export type CreateApplicationData = z.output<typeof CreateApplicationInputSchema>;

export const UpdateApplicationInputSchema = z
  .object({
    company: nonEmptySingleLine().optional(),
    roleTitle: nonEmptySingleLine().optional(),
    jobUrl: SafeHttpUrlSchema.nullable().optional(),
    jdText: NonEmptyJdTextSchema.optional(),
    extractedJd: ExtractedJdSchema.nullable().optional(),
    gapAnalysis: GapAnalysisSchema.nullable().optional(),
    status: ApplicationStatusSchema.optional(),
    notes: CleanMultilineTextSchema.optional(),
    appliedAt: nonEmptySingleLine().nullable().optional(),
  })
  .strict()
  .refine((patch) => Object.values(patch).some((value) => value !== undefined), {
    message: "Update patch must contain at least one field",
  });
export type UpdateApplicationInput = z.input<typeof UpdateApplicationInputSchema>;
export type UpdateApplicationData = z.output<typeof UpdateApplicationInputSchema>;

/* -------------------------------------------------------------------------- */
/*                               Resume versions                              */
/* -------------------------------------------------------------------------- */

export const ResumeVersionRecordSchema = z.object({
  id: nonEmptySingleLine(),
  applicationId: nonEmptySingleLine(),
  versionNumber: z.number().int().min(1),
  tailoredResume: AssembledResumeSchema,
  groundingReport: GroundingReportSchema,
  layoutDensity: LayoutDensitySchema,
  pageCount: PageCountSchema.nullable(),
  createdAt: nonEmptySingleLine(),
});
export type ResumeVersionRecord = z.infer<typeof ResumeVersionRecordSchema>;

export const CreateResumeVersionInputSchema = z.object({
  applicationId: nonEmptySingleLine(),
  tailoredResume: AssembledResumeSchema,
  groundingReport: GroundingReportSchema,
  layoutDensity: LayoutDensitySchema.optional().default("normal"),
  pageCount: PageCountSchema.nullable().optional().default(null),
});
export type CreateResumeVersionInput = z.input<typeof CreateResumeVersionInputSchema>;
export type CreateResumeVersionData = z.output<typeof CreateResumeVersionInputSchema>;

/* -------------------------------------------------------------------------- */
/*                              Application views                             */
/* -------------------------------------------------------------------------- */

export const ApplicationRecordSchema = z.object({
  id: nonEmptySingleLine(),
  company: nonEmptySingleLine(),
  roleTitle: nonEmptySingleLine(),
  jobUrl: SafeHttpUrlSchema.nullable(),
  jdText: CleanMultilineTextSchema,
  extractedJd: ExtractedJdSchema.nullable(),
  gapAnalysis: GapAnalysisSchema.nullable(),
  status: ApplicationStatusSchema,
  notes: CleanMultilineTextSchema,
  appliedAt: nonEmptySingleLine().nullable(),
  createdAt: nonEmptySingleLine(),
  updatedAt: nonEmptySingleLine(),
});
export type ApplicationRecord = z.infer<typeof ApplicationRecordSchema>;

export const ApplicationSummarySchema = z.object({
  id: nonEmptySingleLine(),
  company: nonEmptySingleLine(),
  roleTitle: nonEmptySingleLine(),
  jobUrl: SafeHttpUrlSchema.nullable(),
  status: ApplicationStatusSchema,
  coverageScore: CoverageScoreSchema.nullable(),
  workRightsWarning: nonEmptySingleLine().nullable(),
  versionCount: z.number().int().min(0),
  appliedAt: nonEmptySingleLine().nullable(),
  createdAt: nonEmptySingleLine(),
  updatedAt: nonEmptySingleLine(),
});
export type ApplicationSummary = z.infer<typeof ApplicationSummarySchema>;

export const ApplicationDetailSchema = ApplicationRecordSchema.extend({
  resumeVersions: z.array(ResumeVersionRecordSchema),
});
export type ApplicationDetail = z.infer<typeof ApplicationDetailSchema>;
