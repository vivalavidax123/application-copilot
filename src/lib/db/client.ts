import fs from "node:fs";
import path from "node:path";
import { createClient, type Client } from "@libsql/client";
import { drizzle, type LibSQLDatabase } from "drizzle-orm/libsql";
import { hasControlChars } from "@/domain/schemas";
import * as schema from "./schema";
import { AppRepository } from "./repository";

export const DEFAULT_DATABASE_URL = "file:./data/app.db";

const BOOTSTRAP_SQL = `
CREATE TABLE IF NOT EXISTS profiles (
  id TEXT PRIMARY KEY NOT NULL,
  data_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS applications (
  id TEXT PRIMARY KEY NOT NULL,
  company TEXT NOT NULL,
  role_title TEXT NOT NULL,
  job_url TEXT,
  jd_text TEXT NOT NULL,
  extracted_jd_json TEXT,
  gap_analysis_json TEXT,
  status TEXT NOT NULL,
  notes TEXT NOT NULL DEFAULT '',
  applied_at TEXT,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS resume_versions (
  id TEXT PRIMARY KEY NOT NULL,
  application_id TEXT NOT NULL REFERENCES applications(id) ON DELETE CASCADE,
  version_number INTEGER NOT NULL,
  tailored_resume_json TEXT NOT NULL,
  grounding_report_json TEXT NOT NULL,
  layout_density TEXT NOT NULL DEFAULT 'normal',
  page_count INTEGER,
  created_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS resume_versions_application_version_idx
  ON resume_versions (application_id, version_number);
`;

export type AppDatabase = LibSQLDatabase<typeof schema>;

export interface DbClient {
  /** The URL actually passed to the libsql client. */
  readonly url: string;
  /** Absolute path of the database file, or null for in-memory / remote databases. */
  readonly filePath: string | null;
  readonly client: Client;
  readonly db: AppDatabase;
  /** Idempotently enables foreign keys and creates tables. Safe to call repeatedly. */
  ensureReady(): Promise<void>;
  /**
   * Runs `task` while holding this client's in-process write lock. Local SQLite
   * connections execute synchronously, so a second connection waiting on a
   * busy write lock would block the event loop and starve the holder. Funnelling
   * every write through this lock keeps writes sequential and avoids SQLITE_BUSY.
   */
  runExclusive<T>(task: () => Promise<T>): Promise<T>;
  /**
   * Closes every underlying connection. Note: the native driver releases the
   * OS file handle once its prepared statements are garbage-collected, so on
   * Windows a file may stay locked briefly after this returns.
   */
  close(): void;
}

export interface ResolvedDatabaseUrl {
  url: string;
  filePath: string | null;
}

const IN_MEMORY_URLS = new Set([":memory:", "file::memory:"]);

function decodeFilePath(encoded: string): string {
  let decoded: string;
  try {
    decoded = decodeURIComponent(encoded);
  } catch (error) {
    throw new Error("Malformed percent-encoding in file database URL", { cause: error });
  }
  // Percent-encoded control characters (e.g. %00) must not slip past the raw check.
  if (hasControlChars(decoded)) {
    throw new Error("Database URL must not contain control characters");
  }
  return decoded;
}

/**
 * Normalises a database URL into something `@libsql/client` accepts on both
 * Windows and POSIX, resolving local file paths to absolute paths.
 *
 * Supported forms:
 * - `:memory:` / `file::memory:`
 * - relative file URLs (`file:./data/app.db`) and bare paths (`./data/app.db`)
 * - absolute Windows paths (`file:C:\dir\app.db`, `file:C:/dir/app.db`, `file:///C:/dir/app.db`)
 * - absolute POSIX paths (`file:/tmp/app.db`, `file:///tmp/app.db`)
 * - remote libsql URLs (`libsql:`, `http(s):`, `ws(s):`) are passed through unchanged
 */
export function resolveDatabaseUrl(
  databaseUrl: string,
  cwd: string = process.cwd(),
): ResolvedDatabaseUrl {
  // Checked on the raw input: trimming would silently strip leading/trailing
  // CR/LF/TAB, and an embedded NUL would truncate the path at the native layer.
  if (hasControlChars(databaseUrl)) {
    throw new Error("Database URL must not contain control characters");
  }
  const raw = databaseUrl.trim();
  if (raw.length === 0) {
    throw new Error("Database URL must not be empty");
  }
  if (IN_MEMORY_URLS.has(raw)) {
    return { url: ":memory:", filePath: null };
  }

  const isWindowsDrivePath = /^[A-Za-z]:[\\/]/.test(raw);
  const schemeMatch = /^([A-Za-z][A-Za-z0-9+.-]*):/.exec(raw);
  if (schemeMatch && !isWindowsDrivePath && schemeMatch[1]?.toLowerCase() !== "file") {
    return { url: raw, filePath: null };
  }

  let rest = raw.toLowerCase().startsWith("file:") ? raw.slice("file:".length) : raw;
  // Drop any query string or fragment; options are not supported for local files.
  rest = rest.replace(/[?#].*$/, "");

  if (rest.startsWith("//")) {
    // file://[host]/path form: only an empty host or "localhost" is meaningful locally.
    const withoutSlashes = rest.slice(2);
    const slashIndex = withoutSlashes.indexOf("/");
    const host = slashIndex === -1 ? withoutSlashes : withoutSlashes.slice(0, slashIndex);
    if (host !== "" && host.toLowerCase() !== "localhost") {
      throw new Error(`Unsupported host in file database URL: ${host}`);
    }
    rest = slashIndex === -1 ? "" : decodeFilePath(withoutSlashes.slice(slashIndex));
  }

  // "/C:/dir/app.db" -> "C:/dir/app.db"
  if (/^\/[A-Za-z]:[\\/]/.test(rest)) {
    rest = rest.slice(1);
  }

  if (rest.length === 0) {
    throw new Error(`Database URL does not contain a file path: ${databaseUrl}`);
  }

  const filePath = path.resolve(cwd, rest);
  // libsql accepts "file:C:/dir/app.db" on Windows and "file:/dir/app.db" on POSIX.
  const url = `file:${filePath.replace(/\\/g, "/")}`;
  return { url, filePath };
}

export function createDbClient(databaseUrl?: string): DbClient {
  const resolved = resolveDatabaseUrl(
    databaseUrl ?? process.env.DATABASE_URL ?? DEFAULT_DATABASE_URL,
  );
  if (resolved.filePath !== null) {
    fs.mkdirSync(path.dirname(resolved.filePath), { recursive: true });
  }

  const client = createClient({ url: resolved.url });
  const db = drizzle(client, { schema });

  let readyPromise: Promise<void> | null = null;
  let closed = false;

  const ensureReady = (): Promise<void> => {
    if (closed) {
      return Promise.reject(new Error("Database client has been closed"));
    }
    if (readyPromise === null) {
      readyPromise = (async () => {
        await client.execute("PRAGMA foreign_keys = ON;");
        await client.executeMultiple(BOOTSTRAP_SQL);
      })().catch((error: unknown) => {
        readyPromise = null;
        throw error;
      });
    }
    return readyPromise;
  };

  let writeQueue: Promise<unknown> = Promise.resolve();
  const runExclusive = <T>(task: () => Promise<T>): Promise<T> => {
    const run = writeQueue.then(task, task);
    writeQueue = run.then(
      () => undefined,
      () => undefined,
    );
    return run;
  };

  return {
    url: resolved.url,
    filePath: resolved.filePath,
    client,
    db,
    ensureReady,
    runExclusive,
    close() {
      if (closed) return;
      closed = true;
      client.close();
    },
  };
}

interface DefaultDbCache {
  dbClient?: DbClient;
  repository?: AppRepository;
}

const globalForDb = globalThis as typeof globalThis & {
  __applicationCopilotDb?: DefaultDbCache;
};

function getCache(): DefaultDbCache {
  globalForDb.__applicationCopilotDb ??= {};
  return globalForDb.__applicationCopilotDb;
}

/** Process-wide database client, cached on globalThis to survive dev hot reloads. */
export function getDefaultDb(): DbClient {
  const cache = getCache();
  cache.dbClient ??= createDbClient();
  return cache.dbClient;
}

export function getDefaultRepository(): AppRepository {
  const cache = getCache();
  cache.repository ??= new AppRepository(getDefaultDb());
  return cache.repository;
}
