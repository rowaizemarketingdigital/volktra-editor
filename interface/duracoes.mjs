// Rowaize Editor — duração dos vídeos com MEMÓRIA: o ffmpeg só mede de novo se o arquivo mudou (tamanho ou data).
// Fica em %APPDATA%\VolktraEditor\duracoes.json; apagar é seguro (mede tudo de novo). Usado pelas listas da tela (Cortes).
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ffmpeg } from '../motor/dependencias.mjs';
import { PASTA_APP } from './janela.mjs';

const ARQ = path.join(PASTA_APP, 'duracoes.json');
let memoria = null, timer = null, rodando = 0;
const espera = [];
const ler = () => { if (!memoria) { try { memoria = JSON.parse(fs.readFileSync(ARQ, 'utf8')) || {}; } catch { memoria = {}; } } return memoria; };
function gravar() {
  clearTimeout(timer);
  timer = setTimeout(() => {
    const itens = Object.entries(memoria).slice(-2000); // vídeo apagado: a linha dele sai quando a lista enche
    try { fs.mkdirSync(PASTA_APP, { recursive: true }); fs.writeFileSync(ARQ + '.tmp', JSON.stringify(Object.fromEntries(itens))); fs.renameSync(ARQ + '.tmp', ARQ); } catch {}
  }, 300);
  timer.unref?.();
}
const medir = (arq) => new Promise((ok) => {
  const p = spawn(ffmpeg(), ['-hide_banner', '-i', arq], { windowsHide: true }); let err = '';
  p.stderr.on('data', (d) => { err += d; }); p.on('error', () => ok(0));
  p.on('close', () => { const m = err.match(/Duration: (\d+):(\d+):([\d.]+)/); ok(m ? +m[1] * 3600 + +m[2] * 60 + +m[3] : 0); });
});
/** segundos (0 = não deu para ler: arquivo incompleto; esse resultado não fica guardado). No máximo 4 ffmpeg ao mesmo tempo. */
export async function duracaoDe(arq) {
  const st = await fsp.stat(arq).catch(() => null); if (!st) return 0;
  const m = ler(), chave = path.resolve(arq).toLowerCase(), sinal = `${st.size}|${Math.round(st.mtimeMs)}`;
  if (m[chave]?.sinal === sinal) return m[chave].dur;
  while (rodando >= 4) await new Promise((ok) => espera.push(ok));
  rodando++;
  try {
    const dur = await medir(arq);
    if (dur) { delete m[chave]; m[chave] = { sinal, dur }; gravar(); }
    return dur;
  } finally { rodando--; espera.shift()?.(); }
}
