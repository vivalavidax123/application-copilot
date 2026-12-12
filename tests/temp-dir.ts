import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import v8 from "node:v8";
import vm from "node:vm";

let cachedGc: (() => void) | null | undefined;

/**
 * The native SQLite driver only releases a database file handle once its
 * prepared statements are garbage-collected. On Windows an open handle blocks
 * deletion, so tests force a collection before removing temp databases.
 */
function getGc(): (() => void) | null {
  if (cachedGc !== undefined) return cachedGc;
  const existing = (globalThis as { gc?: () => void }).gc;
  if (typeof existing === "function") {
    cachedGc = existing;
    return cachedGc;
  }
  try {
    v8.setFlagsFromString("--expose-gc");
    const gc: unknown = vm.runInNewContext("gc");
    cachedGc = typeof gc === "function" ? (gc as () => void) : null;
  } catch {
    cachedGc = null;
  }
  return cachedGc;
}

export function makeTempDir(prefix = "application-copilot-test-"): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export async function removeTempDir(dir: string): Promise<void> {
  const gc = getGc();
  for (let attempt = 0; attempt < 10; attempt += 1) {
    gc?.();
    try {
      fs.rmSync(dir, { recursive: true, force: true });
      return;
    } catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (code !== "EPERM" && code !== "EBUSY" && code !== "ENOTEMPTY") throw error;
      await new Promise((resolve) => setTimeout(resolve, 25 * (attempt + 1)));
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
}
