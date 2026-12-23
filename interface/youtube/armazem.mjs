// Módulo YouTube — onde ficam os dados locais (SQLite nativo do Node: node:sqlite).
// Pasta: %APPDATA%\VolktraEditor\youtube\ (fora da pasta do programa: não vai no pacote de venda e
// sobrevive a reinstalar). VOLKTRA_YT_DADOS troca a pasta (usado nos testes).
// Tokens e credenciais NUNCA ficam aqui: vão no cofre (cofre.mjs).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export function pastaDados() {
  const p = process.env.VOLKTRA_YT_DADOS
    || path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'Rowaize Editor', 'youtube');
  fs.mkdirSync(p, { recursive: true });
  return p;
}

const ESQUEMA = `
CREATE TABLE IF NOT EXISTS connections (
  id TEXT PRIMARY KEY, channel_id TEXT NOT NULL, title TEXT, avatar_url TEXT,
  scopes TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'ok', created_at TEXT NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS connections_canal ON connections(channel_id);
CREATE TABLE IF NOT EXISTS quota_ledger (
  id INTEGER PRIMARY KEY AUTOINCREMENT, method TEXT NOT NULL, cost INTEGER NOT NULL,
  connection_id TEXT, at_utc TEXT NOT NULL, day_pt TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS quota_dia ON quota_ledger(day_pt);
CREATE TABLE IF NOT EXISTS search_cache (hash TEXT PRIMARY KEY, query_json TEXT, result_json TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS videos (id TEXT PRIMARY KEY, channel_id TEXT, json TEXT, fetched_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS channels (id TEXT PRIMARY KEY, json TEXT, fetched_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS saved_ideas (video_id TEXT PRIMARY KEY, note TEXT, created_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS analytics_daily (
  connection_id TEXT NOT NULL, date TEXT NOT NULL, views INTEGER, minutes INTEGER,
  subs_gained INTEGER, subs_lost INTEGER, revenue REAL, PRIMARY KEY (connection_id, date)
);
CREATE TABLE IF NOT EXISTS upload_queue (
  id TEXT PRIMARY KEY, connection_id TEXT, file_path TEXT, thumb_path TEXT, metadata_json TEXT,
  publish_at TEXT, status TEXT, session_uri TEXT, video_id TEXT, error TEXT, updated_at TEXT
);
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);
`;

let banco = null;
/** Abre (uma vez) o banco. `arquivo` = ':memory:' nos testes. */
export async function abrirBanco(arquivo) {
  if (banco && !arquivo) return banco;
  let DatabaseSync;
  try { ({ DatabaseSync } = await import('node:sqlite')); }
  catch { throw new Error(`A área YouTube precisa do Node 22.13 ou mais novo (este é o ${process.version}). Rode o "Instalar VolktraEditor.bat" de novo.`); }
  const db = new DatabaseSync(arquivo || path.join(pastaDados(), 'youtube.db'));
  db.exec('PRAGMA journal_mode = WAL;');
  db.exec(ESQUEMA);
  // colunas acrescentadas depois (bancos antigos ganham na hora)
  const colunas = (t) => new Set(db.prepare(`PRAGMA table_info(${t})`).all().map((c) => c.name));
  const fila = colunas('upload_queue');
  for (const [nome, tipo] of [['file_size', 'INTEGER'], ['bytes_sent', 'INTEGER'], ['warning', 'TEXT'], ['created_at', 'TEXT']])
    if (!fila.has(nome)) db.exec(`ALTER TABLE upload_queue ADD COLUMN ${nome} ${tipo}`);
  if (!arquivo) banco = db;
  return db;
}

export function lerAjuste(db, chave, padrao = null) {
  const r = db.prepare('SELECT value FROM settings WHERE key = ?').get(chave);
  if (!r) return padrao;
  try { return JSON.parse(r.value); } catch { return padrao; }
}
export function gravarAjuste(db, chave, valor) {
  db.prepare('INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
    .run(chave, JSON.stringify(valor));
}
