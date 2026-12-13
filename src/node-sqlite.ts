// node:sqlite driver for running the bot in Node (local dev, tests, self-hosting).

import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import type { SqlDriver, SqlValue } from './db.ts';

export class NodeSqlDriver implements SqlDriver {
  readonly sql: DatabaseSync;

  constructor(path: string) {
    if (path !== ':memory:') mkdirSync(dirname(path), { recursive: true });
    this.sql = new DatabaseSync(path);
    this.sql.exec('pragma journal_mode = wal; pragma busy_timeout = 5000;');
  }

  all<T>(query: string, ...args: SqlValue[]): T[] {
    return this.sql.prepare(query).all(...args) as T[];
  }

  close(): void {
    this.sql.close();
  }
}
