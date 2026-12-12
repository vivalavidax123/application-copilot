import fs from "node:fs";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import type { GapAnalysis } from "@/domain/schemas";
import { createDbClient, resolveDatabaseUrl, type DbClient } from "@/lib/db/client";
import {
  AppRepository,
  CorruptedDatabaseRecordError,
  RecordNotFoundError,
} from "@/lib/db/repository";
import { buildAssembledResume, buildGroundingReport, loadDemoProfile } from "../fixtures";
import { makeTempDir, removeTempDir } from "../temp-dir";

let tempDir: string;
let dbClient: DbClient;
let repo: AppRepository;

beforeEach(() => {
  tempDir = makeTempDir();
  dbClient = createDbClient(`file:${path.join(tempDir, "nested", "test.db")}`);
  repo = new AppRepository(dbClient);
});

afterEach(async () => {
  dbClient.close();
  await removeTempDir(tempDir);
  expect(fs.existsSync(tempDir)).toBe(false);
});

const gapAnalysis: GapAnalysis = {
  matchedRequired: ["TypeScript", "React"],
  missingRequired: ["Go"],
  matchedNiceToHave: ["Docker"],
  missingNiceToHave: [],
  coverageScore: 72.5,
  workRightsWarning: "Role requires Australian citizenship or permanent residency",
  tailoringRecommendations: ["Emphasise frontend performance work"],
};

async function createSampleApplication(company = "Example Corp") {
  return repo.createApplication({
    company,
    roleTitle: "Graduate Software Engineer",
    jobUrl: "https://careers.example.com/jobs/123",
    jdText: "We are looking for a graduate engineer.\nMust know TypeScript.",
  });
}

describe("database client", () => {
  it("creates parent directories for file databases", async () => {
    await dbClient.ensureReady();
    expect(dbClient.filePath).not.toBeNull();
    expect(fs.existsSync(dbClient.filePath!)).toBe(true);
  });

  it("is idempotent when bootstrapping", async () => {
    await dbClient.ensureReady();
    await dbClient.ensureReady();
    const second = createDbClient(`file:${dbClient.filePath!}`);
    try {
      await second.ensureReady();
      const fk = await second.client.execute("PRAGMA foreign_keys");
      expect(Number(fk.rows[0]?.foreign_keys)).toBe(1);
    } finally {
      second.close();
    }
  });

  it("supports in-memory databases", async () => {
    const memory = createDbClient(":memory:");
    try {
      const memoryRepo = new AppRepository(memory);
      const created = await memoryRepo.createApplication({
        company: "Memory Co",
        roleTitle: "Engineer",
        jdText: "JD",
      });
      expect((await memoryRepo.getApplicationById(created.id))?.company).toBe("Memory Co");
    } finally {
      memory.close();
    }
  });

  it("opens absolute file URLs in backslash, forward-slash and triple-slash forms", async () => {
    const absolute = path.join(tempDir, "forms", "abs.db");
    const forms = [
      `file:${absolute}`,
      `file:${absolute.replace(/\\/g, "/")}`,
      pathToFileURL(absolute).href,
    ];
    for (const url of forms) {
      const client = createDbClient(url);
      try {
        expect(client.filePath).toBe(absolute);
        await client.ensureReady();
        await client.client.execute("SELECT 1");
      } finally {
        client.close();
      }
    }
    expect(fs.existsSync(absolute)).toBe(true);
  });

  it("resolves relative, Windows and POSIX URLs", () => {
    const cwd = path.resolve(tempDir);
    expect(resolveDatabaseUrl("file:./data/app.db", cwd).filePath).toBe(
      path.resolve(cwd, "data", "app.db"),
    );
    expect(resolveDatabaseUrl(":memory:")).toEqual({ url: ":memory:", filePath: null });
    expect(resolveDatabaseUrl("libsql://example.turso.io").filePath).toBeNull();

    if (process.platform === "win32") {
      expect(resolveDatabaseUrl("file:C:\\Users\\demo\\test.db").url).toBe(
        "file:C:/Users/demo/test.db",
      );
      expect(resolveDatabaseUrl("file:C:/Users/demo/test.db").url).toBe(
        "file:C:/Users/demo/test.db",
      );
      expect(resolveDatabaseUrl("file:///C:/Users/demo/test.db").url).toBe(
        "file:C:/Users/demo/test.db",
      );
    } else {
      expect(resolveDatabaseUrl("file:/tmp/test.db").url).toBe("file:/tmp/test.db");
      expect(resolveDatabaseUrl("file:///tmp/test.db").url).toBe("file:/tmp/test.db");
      expect(resolveDatabaseUrl("file:///tmp/with%20space.db").filePath).toBe("/tmp/with space.db");
    }
  });

  it.each([
    "file:./data/app\x00.db",
    "file:./data/app.db\n",
    "\rfile:./data/app.db",
    "\tfile:./data/app.db",
    "file:./data/app.db\r\n",
    "./data/\x00app.db",
    ":memory:\n",
    "libsql://example.turso.io\x00",
  ])("rejects control characters in database URL %j", (url) => {
    expect(() => resolveDatabaseUrl(url, tempDir)).toThrow(
      /Database URL must not contain control characters/,
    );
    expect(() => createDbClient(url)).toThrow(/must not contain control characters/);
  });

  it("rejects percent-encoded control characters in file URLs", () => {
    expect(() => resolveDatabaseUrl("file:///tmp/app%00.db", tempDir)).toThrow(
      /Database URL must not contain control characters/,
    );
  });

  it.each(["file:///%ZZ", "file:///tmp/%E0%A4%A.db", "file://localhost/%"])(
    "rejects malformed percent-encoding in %j with a clear error",
    (url) => {
      let caught: unknown;
      try {
        resolveDatabaseUrl(url, tempDir);
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(Error);
      expect(caught).not.toBeInstanceOf(URIError);
      expect((caught as Error).message).toMatch(/Malformed percent-encoding/i);
    },
  );
});

describe("profiles", () => {
  it("auto-seeds the demo profile on first read", async () => {
    const profile = await repo.getProfile();
    expect(profile.fullName).toBe("Alex Chen");
    expect(profile.email).toBe("alex.chen@example.com");

    const rows = await dbClient.client.execute("SELECT COUNT(*) AS n FROM profiles");
    expect(Number(rows.rows[0]?.n)).toBe(1);

    await repo.getProfile();
    const again = await dbClient.client.execute("SELECT COUNT(*) AS n FROM profiles");
    expect(Number(again.rows[0]?.n)).toBe(1);
  });

  it("seeds exactly once when concurrent reads hit an empty database", async () => {
    const results = await Promise.all(Array.from({ length: 8 }, () => repo.getProfile()));
    for (const profile of results) {
      expect(profile).toEqual(results[0]);
      expect(profile.fullName).toBe("Alex Chen");
    }
    const rows = await dbClient.client.execute("SELECT COUNT(*) AS n FROM profiles");
    expect(Number(rows.rows[0]?.n)).toBe(1);
  });

  it("fails cleanly instead of recursing when the seeded row cannot be read back", async () => {
    await dbClient.ensureReady();
    // Simulate a seed that never persists: every inserted profile row is removed immediately.
    await dbClient.client.execute(
      `CREATE TRIGGER drop_profile_seed AFTER INSERT ON profiles
       BEGIN DELETE FROM profiles WHERE id = NEW.id; END`,
    );
    await expect(repo.getProfile()).rejects.toBeInstanceOf(RecordNotFoundError);
    await expect(repo.getProfile()).rejects.toMatchObject({ table: "profiles" });
  });

  it("saves and reads back an updated profile", async () => {
    const profile = loadDemoProfile();
    profile.headline = "Backend-leaning Software Engineer";
    profile.skills[0]!.items.push("Go");

    const saved = await repo.saveProfile(profile);
    expect(saved.headline).toBe("Backend-leaning Software Engineer");

    const reread = await repo.getProfile();
    expect(reread.headline).toBe("Backend-leaning Software Engineer");
    expect(reread.skills[0]?.items).toContain("Go");
  });

  it("rejects an invalid profile", async () => {
    const profile = loadDemoProfile();
    profile.projects[0]!.bullets[0]!.id = "exp-1-b1";
    await expect(repo.saveProfile(profile)).rejects.toThrow(/Duplicate bullet id/);
  });
});

describe("applications", () => {
  it("creates, lists, reads, updates and deletes applications", async () => {
    const created = await createSampleApplication();
    expect(created.status).toBe("Saved");
    expect(created.notes).toBe("");
    expect(created.jobUrl).toBe("https://careers.example.com/jobs/123");
    expect(created.extractedJd).toBeNull();
    expect(created.createdAt).toBe(created.updatedAt);

    const list = await repo.listApplications();
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      id: created.id,
      company: "Example Corp",
      versionCount: 0,
      coverageScore: null,
      workRightsWarning: null,
    });

    const detail = await repo.getApplicationById(created.id);
    expect(detail?.jdText).toContain("Must know TypeScript.");
    expect(detail?.resumeVersions).toEqual([]);

    const updated = await repo.updateApplication(created.id, {
      status: "Applied",
      appliedAt: "2026-12-01",
      notes: "Referred by a classmate",
      gapAnalysis,
      extractedJd: {
        company: "Example Corp",
        roleTitle: "Graduate Software Engineer",
        roleFocus: "fullstack",
        requiredSkills: ["TypeScript"],
        niceToHaveSkills: [],
        responsibilities: ["Build features"],
        workRights: { status: "citizen_or_pr", summary: "Citizens or PR only" },
        keywords: ["TypeScript"],
      },
    });
    expect(updated?.status).toBe("Applied");
    expect(updated?.appliedAt).toBe("2026-12-01");
    expect(updated?.gapAnalysis?.coverageScore).toBe(72.5);
    expect(updated?.extractedJd?.roleFocus).toBe("fullstack");
    expect(Date.parse(updated!.updatedAt)).toBeGreaterThan(Date.parse(created.updatedAt));

    const summaries = await repo.listApplications();
    expect(summaries[0]).toMatchObject({
      coverageScore: 72.5,
      workRightsWarning: gapAnalysis.workRightsWarning,
      appliedAt: "2026-12-01",
    });

    const cleared = await repo.updateApplication(created.id, { jobUrl: null, gapAnalysis: null });
    expect(cleared?.jobUrl).toBeNull();
    expect(cleared?.gapAnalysis).toBeNull();

    expect(await repo.deleteApplication(created.id)).toBe(true);
    expect(await repo.deleteApplication(created.id)).toBe(false);
    expect(await repo.getApplicationById(created.id)).toBeNull();
    expect(await repo.listApplications()).toEqual([]);
  });

  it("returns null when updating a missing application", async () => {
    expect(await repo.updateApplication("missing-id", { status: "Offer" })).toBeNull();
  });

  it("rejects an invalid jobUrl", async () => {
    await expect(
      repo.createApplication({
        company: "Example Corp",
        roleTitle: "Engineer",
        jobUrl: "javascript:alert(1)",
        jdText: "JD",
      }),
    ).rejects.toThrow();

    const created = await createSampleApplication();
    await expect(
      repo.updateApplication(created.id, { jobUrl: "https://example.com/\njobs" }),
    ).rejects.toThrow();
  });

  it("rejects an empty update patch", async () => {
    const created = await createSampleApplication();
    await expect(repo.updateApplication(created.id, {})).rejects.toThrow(/at least one field/);
  });

  it("filters by status and orders by most recently updated", async () => {
    const first = await createSampleApplication("First Co");
    const second = await createSampleApplication("Second Co");
    const third = await createSampleApplication("Third Co");

    await repo.updateApplication(first.id, { status: "Interview" });
    await repo.updateApplication(third.id, { status: "Interview" });

    const all = await repo.listApplications();
    expect(all.map((a) => a.company)).toEqual(["Third Co", "First Co", "Second Co"]);

    const interviews = await repo.listApplications("Interview");
    expect(interviews.map((a) => a.id)).toEqual([third.id, first.id]);

    const saved = await repo.listApplications("Saved");
    expect(saved.map((a) => a.id)).toEqual([second.id]);

    expect(await repo.listApplications("Offer")).toEqual([]);
  });
});

describe("resume versions", () => {
  it("creates sequential immutable versions ordered newest first", async () => {
    const application = await createSampleApplication();
    const resume = buildAssembledResume();
    const report = buildGroundingReport();

    const v1 = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: resume,
      groundingReport: report,
    });
    const v2 = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: { ...resume, summary: "Second summary" },
      groundingReport: report,
      layoutDensity: "compact",
      pageCount: 1,
    });
    const v3 = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: { ...resume, summary: "Third summary" },
      groundingReport: report,
    });

    expect([v1.versionNumber, v2.versionNumber, v3.versionNumber]).toEqual([1, 2, 3]);
    expect(v1.layoutDensity).toBe("normal");
    expect(v1.pageCount).toBeNull();
    expect(v2.layoutDensity).toBe("compact");
    expect(v2.pageCount).toBe(1);

    const detail = await repo.getApplicationById(application.id);
    expect(detail?.resumeVersions.map((v) => v.versionNumber)).toEqual([3, 2, 1]);
    expect(detail?.resumeVersions[0]?.tailoredResume.summary).toBe("Third summary");
    expect(detail?.resumeVersions[2]?.tailoredResume.summary).toBe(resume.summary);

    const fetched = await repo.getResumeVersionById(v1.id);
    expect(fetched).toEqual(v1);

    const [summary] = await repo.listApplications();
    expect(summary?.versionCount).toBe(3);

    // Versions are numbered independently per application.
    const other = await createSampleApplication("Other Co");
    const otherV1 = await repo.createResumeVersion({
      applicationId: other.id,
      tailoredResume: resume,
      groundingReport: report,
    });
    expect(otherV1.versionNumber).toBe(1);
  });

  it("advances the parent application's updatedAt and bubbles it to the top of the list", async () => {
    const older = await createSampleApplication("Older Co");
    const newer = await createSampleApplication("Newer Co");
    expect((await repo.listApplications()).map((a) => a.id)).toEqual([newer.id, older.id]);

    const before = (await repo.getApplicationById(older.id))!.updatedAt;
    const version = await repo.createResumeVersion({
      applicationId: older.id,
      tailoredResume: buildAssembledResume(),
      groundingReport: buildGroundingReport(),
    });

    const after = (await repo.getApplicationById(older.id))!.updatedAt;
    expect(Date.parse(after)).toBeGreaterThan(Date.parse(before));
    expect(Date.parse(after)).toBeGreaterThan(Date.parse(newer.updatedAt));
    expect(after).toBe(version.createdAt);

    const list = await repo.listApplications();
    expect(list.map((a) => a.id)).toEqual([older.id, newer.id]);
    expect(list[0]?.versionCount).toBe(1);
  });

  it("does not touch the parent application when version creation fails", async () => {
    const application = await createSampleApplication();
    await expect(
      repo.createResumeVersion({
        applicationId: application.id,
        tailoredResume: buildAssembledResume(),
        groundingReport: { passed: true, errorCount: 1, warningCount: 0, issues: [] },
      }),
    ).rejects.toThrow();
    expect((await repo.getApplicationById(application.id))?.updatedAt).toBe(application.updatedAt);
  });

  it("numbers concurrently created versions without gaps or duplicates", async () => {
    const application = await createSampleApplication();
    const input = {
      applicationId: application.id,
      tailoredResume: buildAssembledResume(),
      groundingReport: buildGroundingReport(),
    };
    const versions = await Promise.all(
      Array.from({ length: 5 }, () => repo.createResumeVersion(input)),
    );
    expect(versions.map((v) => v.versionNumber).sort()).toEqual([1, 2, 3, 4, 5]);
  });

  it("rejects versions for a missing application", async () => {
    await expect(
      repo.createResumeVersion({
        applicationId: "missing-application",
        tailoredResume: buildAssembledResume(),
        groundingReport: buildGroundingReport(),
      }),
    ).rejects.toBeInstanceOf(RecordNotFoundError);
  });

  it("updates layout metadata", async () => {
    const application = await createSampleApplication();
    const version = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: buildAssembledResume(),
      groundingReport: buildGroundingReport(),
    });

    const updated = await repo.updateResumeVersionLayout(version.id, 2, "compact");
    expect(updated).toMatchObject({ id: version.id, pageCount: 2, layoutDensity: "compact" });
    expect((await repo.getResumeVersionById(version.id))?.pageCount).toBe(2);

    expect(await repo.updateResumeVersionLayout("missing-version", 1, "normal")).toBeNull();
    await expect(repo.updateResumeVersionLayout(version.id, 0, "normal")).rejects.toThrow();
    await expect(repo.updateResumeVersionLayout(version.id, 1.5, "normal")).rejects.toThrow();
    await expect(
      repo.updateResumeVersionLayout(version.id, 1, "tiny" as unknown as "normal"),
    ).rejects.toThrow();
  });

  it("cascades deletes to resume versions", async () => {
    const application = await createSampleApplication();
    const version = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: buildAssembledResume(),
      groundingReport: buildGroundingReport(),
    });

    expect(await repo.deleteApplication(application.id)).toBe(true);
    expect(await repo.getResumeVersionById(version.id)).toBeNull();
    const remaining = await dbClient.client.execute({
      sql: "SELECT COUNT(*) AS n FROM resume_versions WHERE application_id = ?",
      args: [application.id],
    });
    expect(Number(remaining.rows[0]?.n)).toBe(0);
  });
});

describe("corrupted JSON guard", () => {
  it("throws for malformed profile JSON", async () => {
    await repo.getProfile();
    await dbClient.client.execute("UPDATE profiles SET data_json = '{not json'");
    const error = await repo.getProfile().catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CorruptedDatabaseRecordError);
    expect(error).toMatchObject({ table: "profiles", column: "data_json", recordId: "default" });
  });

  it("throws for profile JSON that fails schema validation", async () => {
    await repo.getProfile();
    await dbClient.client.execute(`UPDATE profiles SET data_json = '{"fullName": 42}'`);
    await expect(repo.getProfile()).rejects.toBeInstanceOf(CorruptedDatabaseRecordError);
  });

  it("throws for corrupted application JSON columns", async () => {
    const application = await createSampleApplication();
    await dbClient.client.execute({
      sql: "UPDATE applications SET gap_analysis_json = ? WHERE id = ?",
      args: ['{"coverageScore": 500}', application.id],
    });

    const listError = await repo.listApplications().catch((e: unknown) => e);
    expect(listError).toBeInstanceOf(CorruptedDatabaseRecordError);
    expect(listError).toMatchObject({
      table: "applications",
      column: "gap_analysis_json",
      recordId: application.id,
    });

    await dbClient.client.execute({
      sql: "UPDATE applications SET gap_analysis_json = NULL, extracted_jd_json = ? WHERE id = ?",
      args: ["[broken", application.id],
    });
    const detailError = await repo.getApplicationById(application.id).catch((e: unknown) => e);
    expect(detailError).toBeInstanceOf(CorruptedDatabaseRecordError);
    expect(detailError).toMatchObject({ column: "extracted_jd_json" });
  });

  // NUL is covered at the schema level; the native driver truncates bound text at NUL.
  it.each(["", "   ", "2026-12-01\n", "2026-12-01\x07", "\t2026-12-01", "2026-\r12-01"])(
    "throws for an invalid stored applied_at %j",
    async (appliedAt) => {
      const application = await createSampleApplication();
      await dbClient.client.execute({
        sql: "UPDATE applications SET applied_at = ? WHERE id = ?",
        args: [appliedAt, application.id],
      });

      const detailError = await repo.getApplicationById(application.id).catch((e: unknown) => e);
      expect(detailError).toBeInstanceOf(CorruptedDatabaseRecordError);
      expect(detailError).toMatchObject({ table: "applications", recordId: application.id });
      expect((detailError as Error).message).toMatch(/appliedAt/);

      const listError = await repo.listApplications().catch((e: unknown) => e);
      expect(listError).toBeInstanceOf(CorruptedDatabaseRecordError);
      expect((listError as Error).message).toMatch(/appliedAt/);
    },
  );

  it("throws for contradictory stored grounding reports", async () => {
    const application = await createSampleApplication();
    const version = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: buildAssembledResume(),
      groundingReport: buildGroundingReport(),
    });
    await dbClient.client.execute({
      sql: "UPDATE resume_versions SET grounding_report_json = ? WHERE id = ?",
      args: [
        JSON.stringify({ ...buildGroundingReport(), passed: false, warningCount: 0 }),
        version.id,
      ],
    });
    await expect(repo.getResumeVersionById(version.id)).rejects.toMatchObject({
      name: "CorruptedDatabaseRecordError",
      column: "grounding_report_json",
    });
  });

  it("throws for corrupted resume version JSON columns", async () => {
    const application = await createSampleApplication();
    const version = await repo.createResumeVersion({
      applicationId: application.id,
      tailoredResume: buildAssembledResume(),
      groundingReport: buildGroundingReport(),
    });

    await dbClient.client.execute({
      sql: "UPDATE resume_versions SET tailored_resume_json = ? WHERE id = ?",
      args: ["{oops", version.id],
    });
    const error = await repo.getResumeVersionById(version.id).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(CorruptedDatabaseRecordError);
    expect(error).toMatchObject({
      table: "resume_versions",
      column: "tailored_resume_json",
      recordId: version.id,
    });

    await dbClient.client.execute({
      sql: "UPDATE resume_versions SET tailored_resume_json = ?, grounding_report_json = ? WHERE id = ?",
      args: [JSON.stringify(buildAssembledResume()), '{"passed": "yes"}', version.id],
    });
    await expect(repo.getApplicationById(application.id)).rejects.toMatchObject({
      name: "CorruptedDatabaseRecordError",
      column: "grounding_report_json",
    });
  });
});
