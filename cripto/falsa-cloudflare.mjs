// D1 e KV falsas (SQLite do Node e um Map), para os testes e para o ensaio no PC.
import { DatabaseSync } from 'node:sqlite';
import { SCHEMA } from './core.js';

export function falsa(kv = {}, APP_USERS = 'Dário:segredo-de-teste;Ana:maçã:2') {
  const s = new DatabaseSync(':memory:'), mapa = new Map(Object.entries(kv).map(([k, v]) => [k, JSON.stringify(v)]));
  const stmt = (sql, args = []) => ({ bind: (...a) => stmt(sql, a), all: async () => ({ results: s.prepare(sql).all(...args) }),
    first: async () => s.prepare(sql).get(...args) ?? null, run: async () => ({ meta: { changes: Number(s.prepare(sql).run(...args).changes) } }) });
  for (const q of SCHEMA) s.exec(q);
  return { APP_USERS, DB: { prepare: q => stmt(q), batch: async xs => { for (const x of xs) await x.run(); }, s },
           KV: { get: async (k, t) => mapa.has(k) ? (t === 'json' ? JSON.parse(mapa.get(k)) : mapa.get(k)) : null, put: async (k, v) => mapa.set(k, v) } };
}
