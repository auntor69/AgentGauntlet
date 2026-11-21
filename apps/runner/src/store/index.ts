import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";

import { openDatabase } from "./database.ts";
import { migrate } from "./migrations.ts";

export * from "./database.ts";
export * from "./migrations.ts";
export * from "./runs.ts";

export type RunnerStore = {
  db: DatabaseSync;
  path: string;
  close(): void;
};

export function openRunnerStore(dataDir: string): RunnerStore {
  const path = join(dataDir, "gauntlet.db");
  const db = openDatabase(path);
  migrate(db);
  return { db, path, close: () => db.close() };
}
