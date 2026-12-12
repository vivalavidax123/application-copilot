import { describe, expect, it } from "vitest";
import demoProfileJson from "../../fixtures/demo-profile.json";
import {
  AssembledResumeSchema,
  CleanMultilineTextSchema,
  CleanSingleLineTextSchema,
  ApplicationRecordSchema,
  ApplicationSummarySchema,
  CreateApplicationInputSchema,
  GapAnalysisSchema,
  GroundingReportSchema,
  LayoutCheckResultSchema,
  MasterProfileSchema,
  SafeHttpUrlSchema,
  TailoredSelectionSchema,
  UpdateApplicationInputSchema,
  type ApplicationRecord,
  type ApplicationSummary,
  type GapAnalysis,
  type GroundingIssue,
  type GroundingReport,
} from "@/domain/schemas";
import { buildAssembledResume, loadDemoProfile } from "../fixtures";

function issueMessages(result: { success: boolean; error?: { issues: { message: string }[] } }) {
  return result.error?.issues.map((issue) => issue.message) ?? [];
}

describe("demo profile fixture", () => {
  it("validates against MasterProfileSchema", () => {
    const result = MasterProfileSchema.safeParse(demoProfileJson);
    expect(result.success).toBe(true);
  });

  it("uses stable bullet ids", () => {
    const profile = loadDemoProfile();
    expect(profile.experience.map((e) => e.id)).toEqual(["exp-1"]);
    expect(profile.experience[0]?.bullets.map((b) => b.id)).toEqual([
      "exp-1-b1",
      "exp-1-b2",
      "exp-1-b3",
    ]);
    expect(profile.projects.flatMap((p) => p.bullets.map((b) => b.id))).toEqual([
      "proj-1-b1",
      "proj-1-b2",
      "proj-1-b3",
      "proj-2-b1",
      "proj-2-b2",
      "proj-2-b3",
    ]);
  });
});

describe("SafeHttpUrlSchema", () => {
  it("accepts http and https URLs and trims surrounding spaces", () => {
    expect(SafeHttpUrlSchema.parse("https://example.com/jobs/1")).toBe(
      "https://example.com/jobs/1",
    );
    expect(SafeHttpUrlSchema.parse("  http://example.com  ")).toBe("http://example.com");
  });

  it.each([
    "javascript:alert(1)",
    "JavaScript:alert(1)",
    "data:text/html,<script>alert(1)</script>",
    "file:///etc/passwd",
    "ftp://example.com/file",
    "mailto:someone@example.com",
    "not a url",
    "/relative/path",
    "",
    "   ",
  ])("rejects %j", (value) => {
    expect(SafeHttpUrlSchema.safeParse(value).success).toBe(false);
  });

  it.each([
    "https://exa\x00mple.com",
    "https://example.com/\rpath",
    "https://example.com/\npath",
    "https://exa\tmple.com",
    "java\tscript:alert(1)",
    "https://example.com\n",
    "\x00https://example.com",
    "\r\nhttps://example.com",
    "https://example.com\x7f",
  ])("rejects control characters in %j", (value) => {
    expect(SafeHttpUrlSchema.safeParse(value).success).toBe(false);
  });
});

describe("text schemas", () => {
  it("single-line text rejects control characters before trimming", () => {
    expect(CleanSingleLineTextSchema.parse("  hello  ")).toBe("hello");
    for (const value of ["a\nb", "a\rb", "a\tb", "a\x00b", "hello\n", "\thello"]) {
      expect(CleanSingleLineTextSchema.safeParse(value).success).toBe(false);
    }
  });

  it("multiline text allows newlines and tabs but rejects NUL and other control characters", () => {
    expect(CleanMultilineTextSchema.parse("  line 1\r\n\tline 2\n  ")).toBe("line 1\r\n\tline 2");
    for (const value of ["a\x00b", "a\x07b", "a\x1bb", "a\x7fb", "\x00"]) {
      expect(CleanMultilineTextSchema.safeParse(value).success).toBe(false);
    }
  });
});

describe("MasterProfileSchema uniqueness rules", () => {
  it("rejects duplicate education ids", () => {
    const profile = loadDemoProfile();
    const first = profile.education[0]!;
    profile.education.push({ ...first });
    const result = MasterProfileSchema.safeParse(profile);
    expect(result.success).toBe(false);
    expect(issueMessages(result).join("\n")).toMatch(/Duplicate education id "edu-1"/);
    expect(result.error?.issues[0]?.path).toEqual(["education", 1, "id"]);
  });

  it("rejects duplicate experience ids", () => {
    const profile = loadDemoProfile();
    const first = profile.experience[0]!;
    profile.experience.push({
      ...first,
      bullets: [{ id: "exp-dup-b1", text: "Another bullet", tags: [] }],
    });
    const result = MasterProfileSchema.safeParse(profile);
    expect(result.success).toBe(false);
    expect(issueMessages(result).join("\n")).toMatch(/Duplicate experience id "exp-1"/);
  });

  it("rejects duplicate project ids", () => {
    const profile = loadDemoProfile();
    profile.projects[1]!.id = "proj-1";
    const result = MasterProfileSchema.safeParse(profile);
    expect(result.success).toBe(false);
    expect(issueMessages(result).join("\n")).toMatch(/Duplicate project id "proj-1"/);
  });

  it("rejects duplicate bullet ids within a single entry", () => {
    const profile = loadDemoProfile();
    profile.experience[0]!.bullets[1]!.id = "exp-1-b1";
    const result = MasterProfileSchema.safeParse(profile);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["experience", 0, "bullets", 1, "id"]);
    expect(issueMessages(result).join("\n")).toMatch(/Duplicate bullet id "exp-1-b1"/);
  });

  it("rejects duplicate bullet ids across experience and projects", () => {
    const profile = loadDemoProfile();
    profile.projects[0]!.bullets[2]!.id = "exp-1-b2";
    const result = MasterProfileSchema.safeParse(profile);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path).toEqual(["projects", 0, "bullets", 2, "id"]);
    expect(issueMessages(result).join("\n")).toMatch(
      /Duplicate bullet id "exp-1-b2" at projects\[0\]\.bullets\[2\] \(first used at experience\[0\]\.bullets\[1\]\)/,
    );
  });

  it("rejects unsafe profile links and invalid emails", () => {
    const withBadLink = loadDemoProfile();
    withBadLink.links[0]!.url = "javascript:alert(1)";
    expect(MasterProfileSchema.safeParse(withBadLink).success).toBe(false);

    const withBadEmail = loadDemoProfile();
    withBadEmail.email = "not-an-email";
    expect(MasterProfileSchema.safeParse(withBadEmail).success).toBe(false);
  });
});

describe("MasterProfileSchema skillAliases keys", () => {
  it.each(["", "   ", "\t"])("rejects blank key %j", (key) => {
    const profile = loadDemoProfile();
    profile.skillAliases = { [key]: ["TS"] };
    const result = MasterProfileSchema.safeParse(profile);
    expect(result.success).toBe(false);
    expect(result.error?.issues[0]?.path[0]).toBe("skillAliases");
  });

  it.each(["TypeScript\nfoo", "React\x00", "\rNode.js", "Go\x7f", "Rust\tlang"])(
    "rejects key with control characters %j",
    (key) => {
      const profile = loadDemoProfile();
      profile.skillAliases = { [key]: ["alias"] };
      const result = MasterProfileSchema.safeParse(profile);
      expect(result.success).toBe(false);
      expect(result.error?.issues[0]?.path[0]).toBe("skillAliases");
    },
  );

  it("accepts valid keys and trims surrounding spaces", () => {
    const profile = loadDemoProfile();
    profile.skillAliases = { TypeScript: ["TS"], "  Node.js  ": ["Node", "NodeJS"] };
    const parsed = MasterProfileSchema.parse(profile);
    expect(parsed.skillAliases).toEqual({ TypeScript: ["TS"], "Node.js": ["Node", "NodeJS"] });
  });
});

describe("GroundingReportSchema invariants", () => {
  const errorIssue: GroundingIssue = {
    severity: "error",
    code: "INVALID_SOURCE_ID",
    field: "experience[0].bullets[0]",
    message: "Unknown source bullet id",
    sourceBulletId: "exp-9-b1",
  };
  const warningIssue: GroundingIssue = {
    severity: "warning",
    code: "UNKNOWN_SKILL",
    field: "skills[0].items[0]",
    message: "Skill is not present in the master profile",
    token: "Kubernetes",
  };

  function paths(report: GroundingReport) {
    const result = GroundingReportSchema.safeParse(report);
    expect(result.success).toBe(false);
    return result.error?.issues.map((issue) => issue.path) ?? [];
  }

  it("accepts a passing report with zero errors and warnings", () => {
    const report = { passed: true, errorCount: 0, warningCount: 0, issues: [] };
    expect(GroundingReportSchema.safeParse(report).success).toBe(true);
  });

  it("accepts a passing report with only warnings", () => {
    const report = { passed: true, errorCount: 0, warningCount: 1, issues: [warningIssue] };
    expect(GroundingReportSchema.safeParse(report).success).toBe(true);
  });

  it("accepts a failing report with at least one error", () => {
    const report = {
      passed: false,
      errorCount: 2,
      warningCount: 1,
      issues: [errorIssue, warningIssue, { ...errorIssue, code: "EMPTY_CONTENT" as const }],
    };
    expect(GroundingReportSchema.safeParse(report).success).toBe(true);
  });

  it("rejects passed: true when an error issue exists", () => {
    const report = { passed: true, errorCount: 1, warningCount: 0, issues: [errorIssue] };
    expect(paths(report)).toEqual([["passed"]]);
  });

  it("rejects passed: false when there are no error issues", () => {
    const report = { passed: false, errorCount: 0, warningCount: 1, issues: [warningIssue] };
    expect(paths(report)).toEqual([["passed"]]);
  });

  it("rejects a mismatched errorCount", () => {
    const report = { passed: false, errorCount: 3, warningCount: 0, issues: [errorIssue] };
    expect(paths(report)).toEqual([["errorCount"]]);
    const understated = { passed: false, errorCount: 0, warningCount: 0, issues: [errorIssue] };
    expect(paths(understated)).toEqual([["errorCount"]]);
  });

  it("rejects a mismatched warningCount", () => {
    const report = { passed: true, errorCount: 0, warningCount: 0, issues: [warningIssue] };
    expect(paths(report)).toEqual([["warningCount"]]);
    const overstated = { passed: true, errorCount: 0, warningCount: 2, issues: [warningIssue] };
    expect(paths(overstated)).toEqual([["warningCount"]]);
  });

  it("reports every contradiction with a descriptive message", () => {
    const result = GroundingReportSchema.safeParse({
      passed: true,
      errorCount: 0,
      warningCount: 5,
      issues: [errorIssue],
    });
    expect(result.success).toBe(false);
    const messages = issueMessages(result).join("\n");
    expect(messages).toMatch(/errorCount \(0\) does not match the number of error issues \(1\)/);
    expect(messages).toMatch(
      /warningCount \(5\) does not match the number of warning issues \(0\)/,
    );
    expect(messages).toMatch(/passed must be false/);
  });
});

describe("LayoutCheckResultSchema invariants", () => {
  it.each([
    { pageCount: 1, fitsOnePage: true, density: "normal" },
    { pageCount: 1, fitsOnePage: true, density: "compact" },
    { pageCount: 2, fitsOnePage: false, density: "normal" },
    { pageCount: 3, fitsOnePage: false, density: "compact" },
  ])("accepts consistent result %j", (value) => {
    expect(LayoutCheckResultSchema.safeParse(value).success).toBe(true);
  });

  it.each([
    { pageCount: 2, fitsOnePage: true, density: "normal" },
    { pageCount: 1, fitsOnePage: false, density: "compact" },
  ])("rejects contradictory result %j", (value) => {
    const result = LayoutCheckResultSchema.safeParse(value);
    expect(result.success).toBe(false);
    expect(result.error?.issues.map((issue) => issue.path)).toEqual([["fitsOnePage"]]);
    expect(issueMessages(result).join("\n")).toMatch(/fitsOnePage must be/);
  });
});

describe("appliedAt in application views", () => {
  const record: ApplicationRecord = {
    id: "app-1",
    company: "Example Corp",
    roleTitle: "Graduate Engineer",
    jobUrl: null,
    jdText: "Build things.",
    extractedJd: null,
    gapAnalysis: null,
    status: "Applied",
    notes: "",
    appliedAt: "2026-12-01",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
  const summary: ApplicationSummary = {
    id: "app-1",
    company: "Example Corp",
    roleTitle: "Graduate Engineer",
    jobUrl: null,
    status: "Applied",
    coverageScore: null,
    workRightsWarning: null,
    versionCount: 0,
    appliedAt: "2026-12-01",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };

  it("accepts a valid or null appliedAt", () => {
    expect(ApplicationRecordSchema.safeParse(record).success).toBe(true);
    expect(ApplicationRecordSchema.safeParse({ ...record, appliedAt: null }).success).toBe(true);
    expect(ApplicationSummarySchema.safeParse(summary).success).toBe(true);
    expect(ApplicationSummarySchema.safeParse({ ...summary, appliedAt: null }).success).toBe(true);
  });

  it.each(["", "   ", "2026-12-01\n", "2026-12-01\x00", "\t2026-12-01"])(
    "rejects appliedAt %j",
    (appliedAt) => {
      expect(ApplicationRecordSchema.safeParse({ ...record, appliedAt }).success).toBe(false);
      expect(ApplicationSummarySchema.safeParse({ ...summary, appliedAt }).success).toBe(false);
      expect(UpdateApplicationInputSchema.safeParse({ appliedAt }).success).toBe(false);
    },
  );
});

describe("GapAnalysisSchema", () => {
  const base: GapAnalysis = {
    matchedRequired: ["TypeScript"],
    missingRequired: ["Go"],
    matchedNiceToHave: [],
    missingNiceToHave: ["Kubernetes"],
    coverageScore: 50,
    workRightsWarning: null,
    tailoringRecommendations: ["Lead with backend experience"],
  };

  it("accepts a valid analysis", () => {
    expect(GapAnalysisSchema.safeParse(base).success).toBe(true);
    expect(GapAnalysisSchema.safeParse({ ...base, coverageScore: 0 }).success).toBe(true);
    expect(GapAnalysisSchema.safeParse({ ...base, coverageScore: 100 }).success).toBe(true);
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, -1, 101])(
    "rejects coverageScore %s",
    (coverageScore) => {
      expect(GapAnalysisSchema.safeParse({ ...base, coverageScore }).success).toBe(false);
    },
  );
});

describe("application input schemas", () => {
  it("applies defaults when creating an application", () => {
    const parsed = CreateApplicationInputSchema.parse({
      company: "Example Corp",
      roleTitle: "Graduate Engineer",
      jdText: "Build things.",
    });
    expect(parsed.status).toBe("Saved");
    expect(parsed.notes).toBe("");
  });

  it("rejects empty jdText", () => {
    expect(
      CreateApplicationInputSchema.safeParse({
        company: "Example Corp",
        roleTitle: "Graduate Engineer",
        jdText: "   ",
      }).success,
    ).toBe(false);
  });

  it("rejects an empty update patch", () => {
    expect(UpdateApplicationInputSchema.safeParse({}).success).toBe(false);
    expect(UpdateApplicationInputSchema.safeParse({ company: undefined }).success).toBe(false);
  });

  it("rejects unknown keys in an update patch", () => {
    expect(UpdateApplicationInputSchema.safeParse({ unknownField: "x" }).success).toBe(false);
  });

  it("accepts nullable fields in an update patch", () => {
    expect(UpdateApplicationInputSchema.safeParse({ jobUrl: null }).success).toBe(true);
    expect(UpdateApplicationInputSchema.safeParse({ status: "Applied" }).success).toBe(true);
  });
});

describe("tailoring contracts", () => {
  it("validates a TailoredSelection", () => {
    const result = TailoredSelectionSchema.safeParse({
      summary: "Engineer with production TypeScript experience.",
      selectedSkillGroups: [{ category: "Languages", items: ["TypeScript"] }],
      selectedExperience: [
        {
          sourceEntryId: "exp-1",
          bullets: [{ sourceBulletId: "exp-1-b1", tailoredText: "Built a fast search view." }],
        },
      ],
      selectedProjects: [],
    });
    expect(result.success).toBe(true);
  });

  it("strips locked fields that are not part of the TailoredSelection contract", () => {
    const parsed = TailoredSelectionSchema.parse({
      summary: "Summary",
      selectedSkillGroups: [],
      selectedExperience: [],
      selectedProjects: [],
      fullName: "Someone Else",
      education: [],
    });
    expect(parsed).not.toHaveProperty("fullName");
    expect(parsed).not.toHaveProperty("education");
  });

  it("rejects an empty TailoredSelection summary", () => {
    expect(
      TailoredSelectionSchema.safeParse({
        summary: "  ",
        selectedSkillGroups: [],
        selectedExperience: [],
        selectedProjects: [],
      }).success,
    ).toBe(false);
  });

  it("validates an AssembledResume", () => {
    expect(AssembledResumeSchema.safeParse(buildAssembledResume()).success).toBe(true);
  });

  it("rejects an AssembledResume with an unsafe project URL", () => {
    const resume = buildAssembledResume();
    resume.projects[0]!.url = "data:text/html,hi";
    expect(AssembledResumeSchema.safeParse(resume).success).toBe(false);
  });
});
