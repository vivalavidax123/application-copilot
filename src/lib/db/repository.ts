import { randomUUID } from "node:crypto";
import { desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import demoProfileJson from "../../../fixtures/demo-profile.json";
import {
  ApplicationRecordSchema,
  ApplicationStatusSchema,
  ApplicationSummarySchema,
  CreateApplicationInputSchema,
  CreateResumeVersionInputSchema,
  ExtractedJdSchema,
  GapAnalysisSchema,
  GroundingReportSchema,
  LayoutDensitySchema,
  MasterProfileSchema,
  PageCountSchema,
  AssembledResumeSchema,
  ResumeVersionRecordSchema,
  UpdateApplicationInputSchema,
  type ApplicationDetail,
  type ApplicationRecord,
  type ApplicationStatus,
  type ApplicationSummary,
  type CreateApplicationInput,
  type CreateResumeVersionData,
  type CreateResumeVersionInput,
  type GapAnalysis,
  type LayoutDensity,
  type MasterProfile,
  type ResumeVersionRecord,
  type UpdateApplicationInput,
} from "@/domain/schemas";
import type { DbClient } from "./client";
import {
  applications,
  profiles,
  resumeVersions,
  type ApplicationRow,
  type ResumeVersionRow,
} from "./schema";

export const DEFAULT_PROFILE_ID = "default";

/** Raised when a stored row cannot be parsed or no longer satisfies its schema. */
export class CorruptedDatabaseRecordError extends Error {
  readonly table: string;
  readonly column: string;
  readonly recordId: string;

  constructor(table: string, column: string, recordId: string, detail: string, cause?: unknown) {
    super(
      `Corrupted database record in ${table}.${column} (id: ${recordId}): ${detail}`,
      cause === undefined ? undefined : { cause },
    );
    this.name = "CorruptedDatabaseRecordError";
    this.table = table;
    this.column = column;
    this.recordId = recordId;
  }
}

/** Raised when an operation requires a record that does not exist. */
export class RecordNotFoundError extends Error {
  readonly table: string;
  readonly recordId: string;

  constructor(table: string, recordId: string) {
    super(`Record not found in ${table} (id: ${recordId})`);
    this.name = "RecordNotFoundError";
    this.table = table;
    this.recordId = recordId;
  }
}

function formatZodError(error: z.ZodError): string {
  return error.issues
    .map((issue) => `${issue.path.length > 0 ? issue.path.join(".") : "(root)"}: ${issue.message}`)
    .join("; ");
}

function parseJsonColumn<S extends z.ZodType>(
  schema: S,
  raw: string,
  table: string,
  column: string,
  recordId: string,
): z.output<S> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new CorruptedDatabaseRecordError(
      table,
      column,
      recordId,
      `invalid JSON (${detail})`,
      error,
    );
  }
  const result = schema.safeParse(parsed);
  if (!result.success) {
    throw new CorruptedDatabaseRecordError(
      table,
      column,
      recordId,
      `schema validation failed (${formatZodError(result.error)})`,
      result.error,
    );
  }
  return result.data;
}

function parseNullableJsonColumn<S extends z.ZodType>(
  schema: S,
  raw: string | null,
  table: string,
  column: string,
  recordId: string,
): z.output<S> | null {
  return raw === null ? null : parseJsonColumn(schema, raw, table, column, recordId);
}

function validateRecord<S extends z.ZodType>(
  schema: S,
  value: unknown,
  table: string,
  recordId: string,
): z.output<S> {
  const result = schema.safeParse(value);
  if (!result.success) {
    throw new CorruptedDatabaseRecordError(
      table,
      "*",
      recordId,
      `row validation failed (${formatZodError(result.error)})`,
      result.error,
    );
  }
  return result.data;
}

export class AppRepository {
  private lastTimestampMs = 0;

  constructor(private readonly dbClient: DbClient) {}

  private get db() {
    return this.dbClient.db;
  }

  private ready(): Promise<void> {
    return this.dbClient.ensureReady();
  }

  /** Ensures the schema exists, then runs `task` under the client's write lock. */
  private async write<T>(task: () => Promise<T>): Promise<T> {
    await this.ready();
    return this.dbClient.runExclusive(task);
  }

  /** ISO timestamp that strictly increases across calls on this repository. */
  private nextTimestamp(after?: string): string {
    let ms = Date.now();
    const floor = Math.max(this.lastTimestampMs, after ? Date.parse(after) || 0 : 0);
    if (ms <= floor) ms = floor + 1;
    this.lastTimestampMs = ms;
    return new Date(ms).toISOString();
  }

  /* ------------------------------- Profiles ------------------------------- */

  async getProfile(): Promise<MasterProfile> {
    await this.ready();
    let row = await this.findProfileRow();
    if (!row) {
      // Seed under the write lock: a concurrent caller may already have seeded,
      // so re-check before inserting and read the stored row back directly.
      row = await this.write(async () => {
        const existing = await this.findProfileRow();
        if (existing) return existing;
        const seed = MasterProfileSchema.parse(demoProfileJson);
        await this.db
          .insert(profiles)
          .values({
            id: DEFAULT_PROFILE_ID,
            dataJson: JSON.stringify(seed),
            updatedAt: this.nextTimestamp(),
          })
          .onConflictDoNothing();
        const seeded = await this.findProfileRow();
        if (!seeded) {
          throw new RecordNotFoundError("profiles", DEFAULT_PROFILE_ID);
        }
        return seeded;
      });
    }
    return parseJsonColumn(MasterProfileSchema, row.dataJson, "profiles", "data_json", row.id);
  }

  private async findProfileRow() {
    const rows = await this.db
      .select()
      .from(profiles)
      .where(eq(profiles.id, DEFAULT_PROFILE_ID))
      .limit(1);
    return rows[0];
  }

  async saveProfile(profile: MasterProfile): Promise<MasterProfile> {
    const validated = MasterProfileSchema.parse(profile);
    const dataJson = JSON.stringify(validated);
    await this.write(() => {
      const now = this.nextTimestamp();
      return this.db
        .insert(profiles)
        .values({ id: DEFAULT_PROFILE_ID, dataJson, updatedAt: now })
        .onConflictDoUpdate({ target: profiles.id, set: { dataJson, updatedAt: now } });
    });
    return validated;
  }

  /* ----------------------------- Applications ----------------------------- */

  async listApplications(status?: ApplicationStatus): Promise<ApplicationSummary[]> {
    const statusFilter = status === undefined ? undefined : ApplicationStatusSchema.parse(status);
    await this.ready();
    // Fully qualified outer reference: an unqualified "id" would bind to rv.id inside the subquery.
    const versionCount = sql<number>`(SELECT COUNT(*) FROM resume_versions rv WHERE rv.application_id = "applications"."id")`;
    const rows = await this.db
      .select({
        id: applications.id,
        company: applications.company,
        roleTitle: applications.roleTitle,
        jobUrl: applications.jobUrl,
        status: applications.status,
        gapAnalysisJson: applications.gapAnalysisJson,
        appliedAt: applications.appliedAt,
        createdAt: applications.createdAt,
        updatedAt: applications.updatedAt,
        versionCount,
      })
      .from(applications)
      .where(statusFilter === undefined ? undefined : eq(applications.status, statusFilter))
      .orderBy(desc(applications.updatedAt), desc(applications.createdAt));

    return rows.map((row) => {
      const gap: GapAnalysis | null = parseNullableJsonColumn(
        GapAnalysisSchema,
        row.gapAnalysisJson,
        "applications",
        "gap_analysis_json",
        row.id,
      );
      return validateRecord(
        ApplicationSummarySchema,
        {
          id: row.id,
          company: row.company,
          roleTitle: row.roleTitle,
          jobUrl: row.jobUrl,
          status: row.status,
          coverageScore: gap?.coverageScore ?? null,
          workRightsWarning: gap?.workRightsWarning ?? null,
          versionCount: Number(row.versionCount),
          appliedAt: row.appliedAt,
          createdAt: row.createdAt,
          updatedAt: row.updatedAt,
        },
        "applications",
        row.id,
      );
    });
  }

  async getApplicationById(id: string): Promise<ApplicationDetail | null> {
    await this.ready();
    const row = await this.findApplicationRow(id);
    if (!row) return null;
    const record = this.toApplicationRecord(row);
    const versionRows = await this.db
      .select()
      .from(resumeVersions)
      .where(eq(resumeVersions.applicationId, id))
      .orderBy(desc(resumeVersions.versionNumber));
    return {
      ...record,
      resumeVersions: versionRows.map((versionRow) => this.toResumeVersionRecord(versionRow)),
    };
  }

  async createApplication(input: CreateApplicationInput): Promise<ApplicationRecord> {
    const data = CreateApplicationInputSchema.parse(input);
    const row = await this.write(async () => {
      const now = this.nextTimestamp();
      const newRow: ApplicationRow = {
        id: randomUUID(),
        company: data.company,
        roleTitle: data.roleTitle,
        jobUrl: data.jobUrl ?? null,
        jdText: data.jdText,
        extractedJdJson: null,
        gapAnalysisJson: null,
        status: data.status,
        notes: data.notes,
        appliedAt: null,
        createdAt: now,
        updatedAt: now,
      };
      await this.db.insert(applications).values(newRow);
      return newRow;
    });
    return this.toApplicationRecord(row);
  }

  async updateApplication(
    id: string,
    patch: UpdateApplicationInput,
  ): Promise<ApplicationRecord | null> {
    const data = UpdateApplicationInputSchema.parse(patch);

    const set: Partial<ApplicationRow> = {};
    if (data.company !== undefined) set.company = data.company;
    if (data.roleTitle !== undefined) set.roleTitle = data.roleTitle;
    if (data.jobUrl !== undefined) set.jobUrl = data.jobUrl;
    if (data.jdText !== undefined) set.jdText = data.jdText;
    if (data.extractedJd !== undefined) {
      set.extractedJdJson = data.extractedJd === null ? null : JSON.stringify(data.extractedJd);
    }
    if (data.gapAnalysis !== undefined) {
      set.gapAnalysisJson = data.gapAnalysis === null ? null : JSON.stringify(data.gapAnalysis);
    }
    if (data.status !== undefined) set.status = data.status;
    if (data.notes !== undefined) set.notes = data.notes;
    if (data.appliedAt !== undefined) set.appliedAt = data.appliedAt;

    const row = await this.write(async () => {
      const existing = await this.findApplicationRow(id);
      if (!existing) return undefined;
      const updated = await this.db
        .update(applications)
        .set({ ...set, updatedAt: this.nextTimestamp(existing.updatedAt) })
        .where(eq(applications.id, id))
        .returning();
      return updated[0];
    });
    return row ? this.toApplicationRecord(row) : null;
  }

  async deleteApplication(id: string): Promise<boolean> {
    const deleted = await this.write(() =>
      this.db
        .delete(applications)
        .where(eq(applications.id, id))
        .returning({ id: applications.id }),
    );
    return deleted.length > 0;
  }

  /* ---------------------------- Resume versions --------------------------- */

  async createResumeVersion(input: CreateResumeVersionInput): Promise<ResumeVersionRecord> {
    const data = CreateResumeVersionInputSchema.parse(input);
    return this.write(() => this.insertResumeVersion(data));
  }

  private async insertResumeVersion(data: CreateResumeVersionData): Promise<ResumeVersionRecord> {
    const tx = await this.dbClient.client.transaction("write");
    try {
      const parent = await tx.execute({
        sql: "SELECT id, updated_at FROM applications WHERE id = ?",
        args: [data.applicationId],
      });
      const parentRow = parent.rows[0];
      if (!parentRow) {
        throw new RecordNotFoundError("applications", data.applicationId);
      }
      const parentUpdatedAt =
        typeof parentRow.updated_at === "string" ? parentRow.updated_at : undefined;
      // A new version is activity on the parent application: bump its updatedAt
      // so it rises to the top of listApplications().
      const now = this.nextTimestamp(parentUpdatedAt);

      const next = await tx.execute({
        sql: "SELECT COALESCE(MAX(version_number), 0) + 1 AS next FROM resume_versions WHERE application_id = ?",
        args: [data.applicationId],
      });
      const versionNumber = Number(next.rows[0]?.next ?? 1);

      const record: ResumeVersionRecord = {
        id: randomUUID(),
        applicationId: data.applicationId,
        versionNumber,
        tailoredResume: data.tailoredResume,
        groundingReport: data.groundingReport,
        layoutDensity: data.layoutDensity,
        pageCount: data.pageCount,
        createdAt: now,
      };

      await tx.execute({
        sql: `INSERT INTO resume_versions
          (id, application_id, version_number, tailored_resume_json, grounding_report_json, layout_density, page_count, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        args: [
          record.id,
          record.applicationId,
          record.versionNumber,
          JSON.stringify(record.tailoredResume),
          JSON.stringify(record.groundingReport),
          record.layoutDensity,
          record.pageCount,
          record.createdAt,
        ],
      });
      await tx.execute({
        sql: "UPDATE applications SET updated_at = ? WHERE id = ?",
        args: [now, data.applicationId],
      });
      await tx.commit();
      return record;
    } catch (error) {
      if (!tx.closed) await tx.rollback();
      throw error;
    } finally {
      tx.close();
    }
  }

  async getResumeVersionById(id: string): Promise<ResumeVersionRecord | null> {
    await this.ready();
    const rows = await this.db
      .select()
      .from(resumeVersions)
      .where(eq(resumeVersions.id, id))
      .limit(1);
    const row = rows[0];
    return row ? this.toResumeVersionRecord(row) : null;
  }

  async updateResumeVersionLayout(
    id: string,
    pageCount: number,
    density: LayoutDensity,
  ): Promise<ResumeVersionRecord | null> {
    const validPageCount = PageCountSchema.parse(pageCount);
    const validDensity = LayoutDensitySchema.parse(density);
    const updated = await this.write(() =>
      this.db
        .update(resumeVersions)
        .set({ pageCount: validPageCount, layoutDensity: validDensity })
        .where(eq(resumeVersions.id, id))
        .returning(),
    );
    const row = updated[0];
    return row ? this.toResumeVersionRecord(row) : null;
  }

  /* -------------------------------- Mapping ------------------------------- */

  private async findApplicationRow(id: string): Promise<ApplicationRow | undefined> {
    const rows = await this.db.select().from(applications).where(eq(applications.id, id)).limit(1);
    return rows[0];
  }

  private toApplicationRecord(row: ApplicationRow): ApplicationRecord {
    return validateRecord(
      ApplicationRecordSchema,
      {
        id: row.id,
        company: row.company,
        roleTitle: row.roleTitle,
        jobUrl: row.jobUrl,
        jdText: row.jdText,
        extractedJd: parseNullableJsonColumn(
          ExtractedJdSchema,
          row.extractedJdJson,
          "applications",
          "extracted_jd_json",
          row.id,
        ),
        gapAnalysis: parseNullableJsonColumn(
          GapAnalysisSchema,
          row.gapAnalysisJson,
          "applications",
          "gap_analysis_json",
          row.id,
        ),
        status: row.status,
        notes: row.notes,
        appliedAt: row.appliedAt,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
      },
      "applications",
      row.id,
    );
  }

  private toResumeVersionRecord(row: ResumeVersionRow): ResumeVersionRecord {
    return validateRecord(
      ResumeVersionRecordSchema,
      {
        id: row.id,
        applicationId: row.applicationId,
        versionNumber: row.versionNumber,
        tailoredResume: parseJsonColumn(
          AssembledResumeSchema,
          row.tailoredResumeJson,
          "resume_versions",
          "tailored_resume_json",
          row.id,
        ),
        groundingReport: parseJsonColumn(
          GroundingReportSchema,
          row.groundingReportJson,
          "resume_versions",
          "grounding_report_json",
          row.id,
        ),
        layoutDensity: row.layoutDensity,
        pageCount: row.pageCount,
        createdAt: row.createdAt,
      },
      "resume_versions",
      row.id,
    );
  }
}
