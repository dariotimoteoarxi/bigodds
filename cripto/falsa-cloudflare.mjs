// D1 falsa (SQLite do Node), para os testes e para o ensaio no PC.
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from './core.js';

export function falsa(analise = {}, kv = {}, APP_USERS = 'Dário:segredo-de-teste;Ana:maçã:2') {
  const s = new DatabaseSync(':memory:');
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: s.prepare(sql).all(...args) }),
    first: async () => s.prepare(sql).get(...args) ?? null, run: async () => ({ meta: { changes: Number(s.prepare(sql).run(...args).changes) } }) });
  for (const q of SCHEMA) s.exec(q);
  for (const k in analise) s.prepare('insert into cripto_analise values(?,?)').run(k, JSON.stringify(analise[k]));
  return { APP_USERS, DB: { prepare: q => stmt(q), batch: async xs => { for (const x of xs) await x.run(); }, s }, KV: { get: async k => kv[k] ?? null } };
}
