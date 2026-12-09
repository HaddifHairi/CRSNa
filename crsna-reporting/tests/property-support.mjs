import fc from 'fast-check';
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, readFileSync } from 'node:fs';

export const check = (property, options = {}) => fc.assert(property, {
  seed: 20261202, numRuns: 150, ...options,
});

export function reportDatabase() {
  const db = new DatabaseSync(':memory:');
  const dir = new URL('../drizzle/', import.meta.url);
  for (const file of readdirSync(dir).filter(name => name.endsWith('.sql')).sort()) {
    db.exec(readFileSync(new URL(file, dir), 'utf8'));
  }
  return db;
}

export function d1Adapter(db, beforeBatch = () => {}) {
  return {
    prepare(sql) {
      const stmt = db.prepare(sql);
      function bound(values) {
        return {
          sql,
          bind: (...params) => bound(params),
          first: () => stmt.get(...values) ?? null,
          all: () => ({ results: stmt.all(...values) }),
          run: () => ({ meta: stmt.run(...values) }),
        };
      }
      return bound([]);
    },
    async batch(statements) {
      await beforeBatch(statements);
      db.exec('BEGIN');
      try {
        const results = statements.map(stmt => stmt.sql.startsWith('SELECT') ? stmt.all() : stmt.run());
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
}
