import { integer, sqliteTable, text, uniqueIndex } from "drizzle-orm/sqlite-core";

export const profiles = sqliteTable("profiles", {
  id: text("id").primaryKey(),
  dataJson: text("data_json").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const applications = sqliteTable("applications", {
  id: text("id").primaryKey(),
  company: text("company").notNull(),
  roleTitle: text("role_title").notNull(),
  jobUrl: text("job_url"),
  jdText: text("jd_text").notNull(),
  extractedJdJson: text("extracted_jd_json"),
  gapAnalysisJson: text("gap_analysis_json"),
  status: text("status").notNull(),
  notes: text("notes").notNull().default(""),
  appliedAt: text("applied_at"),
  createdAt: text("created_at").notNull(),
  updatedAt: text("updated_at").notNull(),
});

export const resumeVersions = sqliteTable(
  "resume_versions",
  {
    id: text("id").primaryKey(),
    applicationId: text("application_id")
      .notNull()
      .references(() => applications.id, { onDelete: "cascade" }),
    versionNumber: integer("version_number").notNull(),
    tailoredResumeJson: text("tailored_resume_json").notNull(),
    groundingReportJson: text("grounding_report_json").notNull(),
    layoutDensity: text("layout_density").notNull().default("normal"),
    pageCount: integer("page_count"),
    createdAt: text("created_at").notNull(),
  },
  (table) => [
    uniqueIndex("resume_versions_application_version_idx").on(
      table.applicationId,
      table.versionNumber,
    ),
  ],
);

export type ProfileRow = typeof profiles.$inferSelect;
export type ApplicationRow = typeof applications.$inferSelect;
export type ResumeVersionRow = typeof resumeVersions.$inferSelect;
