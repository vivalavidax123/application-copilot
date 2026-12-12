import { describe, expect, it } from "vitest";
import { analyzeGap } from "@/domain/gap-analysis";
import type { ExtractedJd, MasterProfile, WorkRightsStatus } from "@/domain/schemas";
import {
  buildSkillIndex,
  detectTechnologiesInText,
  normalizeSkillToken,
} from "@/domain/skill-aliases";
import { loadDemoProfile } from "../fixtures";

function buildJd(overrides: Partial<ExtractedJd> = {}): ExtractedJd {
  return {
    company: "Acme Software",
    roleTitle: "Graduate Software Engineer",
    roleFocus: "fullstack",
    requiredSkills: [],
    niceToHaveSkills: [],
    responsibilities: ["Build product features"],
    workRights: { status: "unspecified", summary: "Not stated" },
    keywords: [],
    ...overrides,
  };
}

function withWorkRights(profile: MasterProfile, workRights: string): MasterProfile {
  return { ...profile, workRights };
}

describe("skill alias helpers", () => {
  it("normalizes standalone tokens while keeping significant punctuation", () => {
    expect(normalizeSkillToken("  C++ ")).toBe("c++");
    expect(normalizeSkillToken("C#")).toBe("c#");
    expect(normalizeSkillToken(".NET")).toBe(".net");
    expect(normalizeSkillToken("Node.JS")).toBe("node.js");
    expect(normalizeSkillToken("CI/CD")).toBe("ci/cd");
    expect(normalizeSkillToken("ES6+")).toBe("es6+");
    expect(normalizeSkillToken("Tailwind    CSS")).toBe("tailwind css");
  });

  it("resolves ambiguous aliases as standalone tokens", () => {
    const index = buildSkillIndex(loadDemoProfile());
    expect(index.resolveCanonical("next")).toBe("Next.js");
    expect(index.resolveCanonical("ts")).toBe("TypeScript");
    expect(index.resolveCanonical("postgres")).toBe("PostgreSQL");
    expect(index.resolveCanonical("rest")).toBe("REST APIs");
    expect(index.resolveCanonical("Kubernetes")).toBeNull();
    expect(index.canonicalizeTerm("go")).toBe("Go");
    expect(index.canonicalizeTerm("k8s")).toBe("Kubernetes");
    expect(index.hasSkill("FastAPI")).toBe(true); // from project techStack
    expect(index.hasSkill("performance")).toBe(true); // from bullet tags
  });

  it("merges profile-specific alias groups", () => {
    const profile = loadDemoProfile();
    profile.skillAliases = { ...profile.skillAliases, "LLM APIs": ["Gemini API"] };
    const index = buildSkillIndex(profile);
    expect(index.resolveCanonical("gemini api")).toBe("LLM APIs");
    expect(index.canonicalKey("Gemini API")).toBe(index.canonicalKey("LLMs"));
  });

  it("detects technologies in prose with safe boundaries", () => {
    const detected = detectTechnologiesInText(
      "Built services in C++, C#, .NET and Node.js with a CI/CD pipeline, ES6+ and Next.js on K8s.",
    ).map((tech) => tech.canonical);
    expect(detected).toEqual([
      "C++",
      "C#",
      ".NET",
      "Node.js",
      "Continuous Integration",
      "JavaScript",
      "Next.js",
      "Kubernetes",
    ]);
  });

  it("does not detect English words as technologies", () => {
    const prose =
      "Designed to go beyond baseline targets for the next release cycle and the rest of the team; " +
      "we express interest in a swift response by spring 2025. Go to the docs next week.";
    expect(detectTechnologiesInText(prose)).toEqual([]);
  });

  it("detects capitalised ambiguous names in technology contexts", () => {
    const detected = detectTechnologiesInText(
      "Skills: Go, Rust, Swift, REST and Express; services written in Go and Spring Boot.",
    ).map((tech) => tech.canonical);
    expect(detected).toEqual(["Go", "Rust", "Swift", "REST APIs", "Express.js", "Spring Boot"]);

    expect(
      detectTechnologiesInText(
        "Built microservices in Go and Python using Go for backend APIs.",
      ).map((tech) => tech.canonical),
    ).toEqual(["Go", "Python"]);
  });

  it("prefers the longest overlapping match", () => {
    expect(detectTechnologiesInText("Styled with Tailwind CSS")).toEqual([
      { canonical: "Tailwind CSS", matchedText: "Tailwind CSS" },
    ]);
    expect(detectTechnologiesInText("Used Docker Compose")).toEqual([
      { canonical: "Docker", matchedText: "Docker Compose" },
    ]);
  });
});

describe("analyzeGap skill matching", () => {
  it("matches exact skills and aliases against the profile", () => {
    const gap = analyzeGap(
      loadDemoProfile(),
      buildJd({
        requiredSkills: ["Postgres", "TS", "RAG", "NodeJS", "Tailwind", "Restful", "Kubernetes"],
        niceToHaveSkills: ["Next", "GraphQL"],
      }),
    );
    expect(gap.matchedRequired).toEqual(["Postgres", "TS", "RAG", "NodeJS", "Tailwind", "Restful"]);
    expect(gap.missingRequired).toEqual(["Kubernetes"]);
    expect(gap.matchedNiceToHave).toEqual(["Next"]);
    expect(gap.missingNiceToHave).toEqual(["GraphQL"]);
  });

  it("deduplicates case-insensitively, by alias, and across lists", () => {
    const gap = analyzeGap(
      loadDemoProfile(),
      buildJd({
        requiredSkills: ["TypeScript", "typescript", "TS", "PostgreSQL", "Postgres", "Go"],
        niceToHaveSkills: ["ts", "React", "react.js", "golang"],
      }),
    );
    expect(gap.matchedRequired).toEqual(["TypeScript", "PostgreSQL"]);
    expect(gap.missingRequired).toEqual(["Go"]);
    expect(gap.matchedNiceToHave).toEqual(["React"]);
    expect(gap.missingNiceToHave).toEqual([]);
  });
});

describe("analyzeGap coverage score", () => {
  const profile = loadDemoProfile();

  it("returns 100 when both lists are empty", () => {
    expect(analyzeGap(profile, buildJd()).coverageScore).toBe(100);
  });

  it("uses the nice-to-have rate when no required skills are listed", () => {
    const gap = analyzeGap(profile, buildJd({ niceToHaveSkills: ["React", "Rust", "Go"] }));
    expect(gap.coverageScore).toBe(33.3);
  });

  it("uses the required rate when no nice-to-have skills are listed", () => {
    const gap = analyzeGap(profile, buildJd({ requiredSkills: ["React", "Rust"] }));
    expect(gap.coverageScore).toBe(50);
  });

  it("weights required 80% and nice-to-have 20%", () => {
    const gap = analyzeGap(
      profile,
      buildJd({
        requiredSkills: ["React", "TypeScript", "Kubernetes", "Rust"],
        niceToHaveSkills: ["Redis", "GraphQL"],
      }),
    );
    // 0.8 * 50 + 0.2 * 50
    expect(gap.coverageScore).toBe(50);

    const allMatched = analyzeGap(
      profile,
      buildJd({ requiredSkills: ["React", "Python", "SQL"], niceToHaveSkills: ["Go"] }),
    );
    expect(allMatched.coverageScore).toBe(80);
  });

  it("always yields a finite score", () => {
    const gap = analyzeGap(profile, buildJd({ requiredSkills: ["Rust"], niceToHaveSkills: [] }));
    expect(Number.isFinite(gap.coverageScore)).toBe(true);
    expect(gap.coverageScore).toBe(0);
  });
});

describe("analyzeGap work rights", () => {
  const statuses: WorkRightsStatus[] = ["citizen_only", "citizen_or_pr", "open", "unspecified"];
  const studentProfile = loadDemoProfile();
  const citizenProfile = withWorkRights(loadDemoProfile(), "Australian Citizen");
  const prProfile = withWorkRights(loadDemoProfile(), "Australian Permanent Resident");

  function warningFor(profile: MasterProfile, status: WorkRightsStatus): string | null {
    return analyzeGap(
      profile,
      buildJd({ workRights: { status, summary: "Requirement wording from JD" } }),
    ).workRightsWarning;
  }

  it("warns a student-visa profile for citizenship-restricted roles only", () => {
    const results = Object.fromEntries(statuses.map((s) => [s, warningFor(studentProfile, s)]));
    expect(results.citizen_only).toMatch(/requires citizenship/);
    expect(results.citizen_only).toContain("Student Visa (Subclass 500)");
    expect(results.citizen_or_pr).toMatch(/citizenship or permanent residency/);
    expect(results.citizen_or_pr).toContain("Requirement wording from JD");
    expect(results.open).toBeNull();
    expect(results.unspecified).toBeNull();
  });

  it("does not warn citizens", () => {
    for (const status of statuses) expect(warningFor(citizenProfile, status)).toBeNull();
  });

  it("warns permanent residents only for citizen-only roles", () => {
    expect(warningFor(prProfile, "citizen_only")).not.toBeNull();
    expect(warningFor(prProfile, "citizen_or_pr")).toBeNull();
    expect(warningFor(withWorkRights(loadDemoProfile(), "PR holder"), "citizen_or_pr")).toBeNull();
  });

  it.each([
    // [profile work rights, citizen_only warns?, citizen_or_pr warns?]
    ["Australian Citizen (no visa sponsorship required)", false, false],
    ["Australian citizen; does not require sponsorship", false, false],
    ["Australian Citizen, able to work without visa sponsorship", false, false],
    ["Australian Permanent Resident (Subclass 189 visa)", true, false],
    ["Permanent residency (subclass 190), no sponsorship needed", true, false],
    ["PR (Subclass 801)", true, false],
    ["Student Visa (Subclass 500) - Eligible for 48 hours/fortnight during semester", true, true],
    ["Temporary Graduate Visa (Subclass 485) - requires sponsorship", true, true],
    ["Working holiday visa (subclass 417)", true, true],
    ["Bridging visa", true, true],
    ["Skilled visa (Subclass 482)", true, true],
    ["Needs visa sponsorship", true, true],
    ["Not a permanent resident; valid work visa", true, true],
    ["Non-PR, valid work visa", true, true],
    ["Not an Australian citizen", true, true],
  ] as const)("classifies %j", (workRights, citizenOnlyWarns, citizenOrPrWarns) => {
    const profile = withWorkRights(loadDemoProfile(), workRights);
    expect(warningFor(profile, "citizen_only") !== null).toBe(citizenOnlyWarns);
    expect(warningFor(profile, "citizen_or_pr") !== null).toBe(citizenOrPrWarns);
    expect(warningFor(profile, "open")).toBeNull();
    expect(warningFor(profile, "unspecified")).toBeNull();
  });

  it("keeps warnings single-line even with multiline JD summaries", () => {
    const gap = analyzeGap(
      studentProfile,
      buildJd({ workRights: { status: "citizen_only", summary: "Must be a citizen" } }),
    );
    expect(gap.workRightsWarning).not.toMatch(/[\n\r]/);
  });
});

describe("analyzeGap recommendations", () => {
  it("highlights matched skills, relevant entries and transparent gaps", () => {
    const gap = analyzeGap(
      loadDemoProfile(),
      buildJd({
        roleFocus: "backend",
        requiredSkills: ["PostgreSQL", "Node.js", "Kubernetes"],
        niceToHaveSkills: ["GraphQL"],
        workRights: {
          status: "citizen_or_pr",
          summary: "Australian citizens or permanent residents only",
          graduationYearHint: "graduating in 2026",
        },
      }),
    );
    const text = gap.tailoringRecommendations.join("\n");
    expect(text).toMatch(/PostgreSQL, Node\.js/);
    expect(text).toMatch(/Example Fintech Pty Ltd|ShiftBoard|StudyMate/);
    expect(text).toMatch(/Kubernetes as genuine gaps: do not list them as skills/);
    expect(text).toMatch(/GraphQL/);
    expect(text).toMatch(/Verify your work-rights eligibility/);
    expect(text).toMatch(/graduating in 2026.*Nov 2026 \(Expected\)/);
    expect(text).not.toMatch(/\b(?:claim|add) Kubernetes\b/i);
    for (const recommendation of gap.tailoringRecommendations) {
      expect(recommendation).not.toMatch(/[\n\r]/);
    }
  });

  it("always returns at least one recommendation", () => {
    const gap = analyzeGap(loadDemoProfile(), buildJd({ roleFocus: "general" }));
    expect(gap.tailoringRecommendations.length).toBeGreaterThan(0);
  });
});
