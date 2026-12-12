import { describe, expect, it } from "vitest";
import { extractNumericTokens, runGroundingGate } from "@/domain/grounding-gate";
import type { AssembledBullet, AssembledResume, GroundingIssue } from "@/domain/schemas";
import { buildAssembledResume, loadDemoProfile } from "../fixtures";

const profile = loadDemoProfile();

function freshResume(): AssembledResume {
  return structuredClone(buildAssembledResume(loadDemoProfile()));
}

function bullet(resume: AssembledResume, id: string): AssembledBullet {
  for (const entry of [...resume.experience, ...resume.projects]) {
    const found = entry.bullets.find((item) => item.sourceBulletId === id);
    if (found) return found;
  }
  throw new Error(`bullet ${id} not found`);
}

function codes(issues: readonly GroundingIssue[]): string[] {
  return issues.map((issue) => issue.code);
}

describe("runGroundingGate: clean resumes", () => {
  it("passes the demo resume with no issues", () => {
    const report = runGroundingGate(profile, freshResume());
    expect(report).toEqual({ passed: true, errorCount: 0, warningCount: 0, issues: [] });
  });

  it("accepts alias rewordings of known skills", () => {
    const resume = freshResume();
    bullet(resume, "exp-1-b2").tailoredText =
      "Added composite Postgres indexes and rewrote two N+1 queries in a NodeJS service, reducing p95 API latency by 63% on the reconciliation workflow.";
    bullet(resume, "exp-1-b1").tailoredText =
      "Built a ReactJS and TS transaction search view on a paginated RESTful endpoint, cutting median page load time from 1.8s to 420ms for 12,000 internal users.";
    bullet(resume, "proj-1-b1").tailoredText =
      "Designed a RAG pipeline over 1,200 lecture PDFs using pgvector, returning cited answers with a median response time of 1.4s.";
    resume.summary = "Full-stack engineer using TS, Postgres and RAG with LLMs.";
    resume.skills = [{ category: "Core", items: ["TS", "Postgres", "RAG", "Tailwind", "Next"] }];

    const report = runGroundingGate(profile, resume);
    expect(report.issues).toEqual([]);
    expect(report.passed).toBe(true);
  });

  it("accepts unit reformatting and number words", () => {
    const resume = freshResume();
    bullet(resume, "exp-1-b1").tailoredText =
      "Cut median page load time from 1800ms to 0.42s for 12k internal users with a React and TypeScript search view.";
    bullet(resume, "exp-1-b2").tailoredText =
      "Rewrote 2 N+1 queries and added composite PostgreSQL indexes, reducing p95 API latency by 63%.";
    bullet(resume, "proj-1-b2").tailoredText =
      "Improved answer citation accuracy from 72% to 91% across 3 chunking strategies using 150 labelled questions.";
    bullet(resume, "proj-1-b3").tailoredText =
      "Enabled 1-command local setup for 40 classmates by containerising the API with Docker Compose.";

    const report = runGroundingGate(profile, resume);
    expect(report.warningCount).toBe(0);
    expect(report.errorCount).toBe(0);
  });

  it("does not flag ordinary English words that collide with technology names", () => {
    const resume = freshResume();
    resume.summary =
      "Engineer who likes to go beyond baseline targets, plans for the next release cycle and supports the rest of the team.";
    bullet(resume, "exp-1-b3").tailoredText =
      "Wrote 85 Vitest unit and integration tests, designed to go beyond baseline targets for the rest of the team, raising module coverage from 41% to 88% for the next release cycle.";
    const report = runGroundingGate(profile, resume);
    expect(report.issues).toEqual([]);
  });
});

describe("runGroundingGate: skills", () => {
  it("rejects invented skills in the skills section", () => {
    const resume = freshResume();
    resume.skills = [{ category: "Languages", items: ["TypeScript", "Kubernetes"] }];
    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(false);
    expect(report.issues).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "UNKNOWN_SKILL",
        field: "skills[0].items[1]",
        token: "Kubernetes",
      }),
    ]);
  });

  it.each([
    ["Rust", "Rewrote the Node.js service in Rust"],
    ["Go", "Built microservices in Go and TypeScript"],
    ["Kubernetes", "Deployed the service on Kubernetes"],
    ["C++", "Added a C++ extension"],
    ["AWS", "Hosted the service on AWS"],
    ["GraphQL", "Exposed results through GraphQL"],
    [".NET", "Ported the job to .NET"],
  ])("catches %s sneaked into a bullet", (token, prefix) => {
    const resume = freshResume();
    const target = bullet(resume, "exp-1-b2");
    target.tailoredText = `${prefix}, reducing p95 API latency by 63% on the reconciliation workflow.`;
    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(false);
    expect(report.issues).toEqual([
      expect.objectContaining({
        severity: "error",
        code: "UNKNOWN_SKILL",
        field: "experience[0].bullets[1].tailoredText",
        token,
        sourceBulletId: "exp-1-b2",
      }),
    ]);
  });

  it("catches invented technologies in the summary once per technology", () => {
    const resume = freshResume();
    resume.summary = "TypeScript engineer with Kubernetes, AWS and more Kubernetes experience.";
    const report = runGroundingGate(profile, resume);
    expect(report.issues.map((issue) => [issue.code, issue.field, issue.token])).toEqual([
      ["UNKNOWN_SKILL", "summary", "Kubernetes"],
      ["UNKNOWN_SKILL", "summary", "AWS"],
    ]);
  });

  it("allows technologies already present in the source bullet or profile prose", () => {
    const resume = freshResume();
    // WebSocket and CI are not listed skills but appear in the source bullets.
    bullet(resume, "proj-2-b2").tailoredText =
      "Broadcast shift changes to 500 concurrent WebSocket clients via a Redis-backed pub/sub layer in Node.js with sub-200ms delivery.";
    resume.summary = "Engineer who keeps CI pipelines green and ships WebSocket features.";
    expect(runGroundingGate(profile, resume).issues).toEqual([]);
  });
});

describe("runGroundingGate: numbers", () => {
  it("flags altered and invented metrics as warnings", () => {
    const resume = freshResume();
    bullet(resume, "exp-1-b3").tailoredText =
      "Wrote 85 Vitest tests and wired them into GitHub Actions, raising module coverage from 85% to 88% for 10,000 users.";
    bullet(resume, "exp-1-b2").tailoredText =
      "Added composite PostgreSQL indexes and rewrote two N+1 queries in a Node.js service, reducing p95 API latency by 90%.";

    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(true);
    expect(report.errorCount).toBe(0);
    expect(report.warningCount).toBe(3);
    expect(report.issues.map((issue) => [issue.code, issue.severity, issue.token])).toEqual([
      ["UNVERIFIED_NUMBER", "warning", "90%"],
      ["UNVERIFIED_NUMBER", "warning", "85%"],
      ["UNVERIFIED_NUMBER", "warning", "10,000"],
    ]);
    expect(report.issues[0]?.sourceBulletId).toBe("exp-1-b2");
    expect(report.issues[2]?.sourceBulletId).toBe("exp-1-b3");
  });

  it("flags fabricated numbers in the summary", () => {
    const resume = freshResume();
    resume.summary = "Senior engineer with 5+ years of experience leading 20 engineers.";
    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(true);
    expect(report.errorCount).toBe(0);
    expect(report.warningCount).toBe(2);
    expect(report.issues).toEqual([
      expect.objectContaining({
        severity: "warning",
        code: "UNVERIFIED_NUMBER",
        field: "summary",
        token: "5",
      }),
      expect.objectContaining({
        severity: "warning",
        code: "UNVERIFIED_NUMBER",
        field: "summary",
        token: "20",
      }),
    ]);
  });

  it("reports each fabricated summary number once", () => {
    const resume = freshResume();
    resume.summary = "Led 20 engineers across 20 squads, with a 3.8 GPA.";
    const report = runGroundingGate(profile, resume);
    expect(report.issues.map((issue) => [issue.field, issue.token])).toEqual([["summary", "20"]]);
  });

  it.each([
    "Final-year CS student with 3.8 GPA who cut latency by 63% across 12,000 users.",
    "Graduating in 2026; cut page load time from 1800ms to 420ms for 12k users.",
    "Dean's List 2023 and 2024 student who wrote 85 tests and raised coverage to 88%.",
  ])("accepts profile-grounded numbers in the summary: %j", (summary) => {
    const resume = freshResume();
    resume.summary = summary;
    const report = runGroundingGate(profile, resume);
    expect(report.warningCount).toBe(0);
    expect(report.issues).toEqual([]);
  });

  it("treats fixed identifiers verbatim", () => {
    const resume = freshResume();
    bullet(resume, "exp-1-b2").tailoredText =
      "Rewrote two N+1 queries in a Node.js service with PostgreSQL indexes, reducing p99 API latency by 63%.";
    const report = runGroundingGate(profile, resume);
    expect(report.issues.map((issue) => issue.token)).toEqual(["p99"]);
  });

  it("extracts canonical numeric values", () => {
    const values = (text: string) =>
      extractNumericTokens(text).map((token) => `${token.kind}:${String(token.value)}`);
    expect(values("from 1.8s to 420ms")).toEqual(["time_ms:1800", "time_ms:420"]);
    expect(values("1800ms and 0.2 seconds")).toEqual(["time_ms:1800", "time_ms:200"]);
    expect(values("12,000 users vs 12k users and 1.5k and 1.2m")).toEqual([
      "count:12000",
      "count:12000",
      "count:1500",
      "count:1200000",
    ]);
    expect(values("63% and 3x and 2.5x")).toEqual(["percent:63", "multiplier:3", "multiplier:2.5"]);
    expect(values("two N+1 queries, p95, HTML5, ES6+, HTTP/2, S3, OAuth2, K8s, Web3")).toEqual([
      "identifier:n+1",
      "identifier:p95",
      "identifier:html5",
      "identifier:es6+",
      "identifier:http/2",
      "identifier:s3",
      "identifier:oauth2",
      "identifier:k8s",
      "identifier:web3",
      "count:2",
    ]);
    expect(values("one-command setup across three strategies")).toEqual(["count:1", "count:3"]);
  });
});

describe("runGroundingGate: locked fields and provenance", () => {
  it("catches tampered locked fields", () => {
    const resume = freshResume();
    resume.email = "someone.else@example.com";
    resume.experience[0]!.company = "Bigger Bank Ltd";
    resume.experience[0]!.startDate = "Jan 2024";
    resume.education[0]!.gpa = "4.0 / 4.0";
    resume.projects[0]!.techStack = ["Python", "Kubernetes"];

    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(false);
    const mismatches = report.issues.filter((issue) => issue.code === "LOCKED_FIELD_MISMATCH");
    expect(mismatches.map((issue) => issue.field)).toEqual([
      "email",
      "education",
      "experience[0].company",
      "experience[0].startDate",
      "projects[0].techStack",
    ]);
    for (const issue of mismatches) expect(issue.severity).toBe("error");
  });

  it("catches tampered originalText and duplicate bullet ids", () => {
    const resume = freshResume();
    bullet(resume, "exp-1-b1").originalText = "Built an entirely different feature.";
    resume.projects[1]!.bullets.push({ ...resume.projects[1]!.bullets[0]! });

    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(false);
    expect(report.issues.map((issue) => [issue.code, issue.field, issue.sourceBulletId])).toEqual([
      ["INVALID_SOURCE_ID", "experience[0].bullets[0].originalText", "exp-1-b1"],
      ["INVALID_SOURCE_ID", "projects[1].bullets[3].sourceBulletId", "proj-2-b1"],
    ]);
  });

  it("catches unknown ids, foreign bullets and duplicate entries", () => {
    const resume = freshResume();
    resume.experience[0]!.bullets[0]!.sourceBulletId = "proj-1-b1";
    resume.experience[0]!.bullets[0]!.originalText = profile.projects[0]!.bullets[0]!.text;
    resume.experience[0]!.bullets[0]!.tailoredText = profile.projects[0]!.bullets[0]!.text;
    resume.projects.push({ ...structuredClone(resume.projects[0]!), sourceEntryId: "proj-404" });
    resume.projects.push(structuredClone(resume.projects[1]!));

    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(false);
    expect(codes(report.issues).every((code) => code === "INVALID_SOURCE_ID")).toBe(true);
    const messages = report.issues.map((issue) => issue.message).join("\n");
    expect(messages).toMatch(/belongs to entry "proj-1", not "exp-1"/);
    expect(messages).toMatch(/Unknown project entry id "proj-404"/);
    expect(messages).toMatch(/Duplicate project entry id "proj-2"/);
    expect(messages).toMatch(/Duplicate source bullet id "proj-1-b1"/);
  });
});

describe("runGroundingGate: empty content and prior issues", () => {
  it("flags a resume without experience or projects", () => {
    const resume = freshResume();
    resume.experience = [];
    resume.projects = [];
    const report = runGroundingGate(profile, resume);
    expect(report.passed).toBe(false);
    expect(report.issues).toEqual([
      expect.objectContaining({ severity: "error", code: "EMPTY_CONTENT", field: "experience" }),
    ]);
  });

  it("flags entries without bullets", () => {
    const resume = freshResume();
    resume.experience[0]!.bullets = [];
    resume.projects[1]!.bullets = [];
    const report = runGroundingGate(profile, resume);
    expect(report.issues.map((issue) => [issue.code, issue.field])).toEqual([
      ["EMPTY_CONTENT", "experience[0].bullets"],
      ["EMPTY_CONTENT", "projects[1].bullets"],
    ]);
  });

  it("merges prior issues into counts without duplicating them", () => {
    const prior: GroundingIssue[] = [
      {
        severity: "error",
        code: "INVALID_SOURCE_ID",
        field: "selectedExperience[1].sourceEntryId",
        message: 'Unknown experience entry id\n"exp-9"',
        token: "exp-9",
      },
      {
        severity: "error",
        code: "INVALID_SOURCE_ID",
        field: "selectedExperience[1].sourceEntryId",
        message: 'Unknown experience entry id "exp-9"',
        token: "exp-9",
      },
      {
        severity: "warning",
        code: "UNVERIFIED_NUMBER",
        field: "summary",
        message: "Example prior warning",
      },
    ];
    const report = runGroundingGate(profile, freshResume(), prior);
    expect(report.errorCount).toBe(1);
    expect(report.warningCount).toBe(1);
    expect(report.passed).toBe(false);
    expect(report.issues[0]?.message).toBe('Unknown experience entry id "exp-9"');
  });

  it("passes with only prior warnings", () => {
    const report = runGroundingGate(profile, freshResume(), [
      { severity: "warning", code: "UNVERIFIED_NUMBER", field: "summary", message: "Check" },
    ]);
    expect(report).toMatchObject({ passed: true, errorCount: 0, warningCount: 1 });
  });
});
