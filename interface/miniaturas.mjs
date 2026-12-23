// Rowaize Editor — miniatura dos cartões de "Meus vídeos": um quadro do vídeo pronto (ou do original), em JPG pequeno.
// Guardada em %APPDATA%\VolktraEditor\miniaturas (fora da pasta do vídeo: não suja o projeto) e refeita só quando a fonte muda.
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ffmpeg } from '../motor/dependencias.mjs';
import { PASTA_APP } from './janela.mjs';
import { duracaoDe } from './duracoes.mjs';

const PASTA = path.join(PASTA_APP, 'miniaturas');
const EXT_VIDEO = /\.(mp4|mov|mkv|webm|avi|m4v)$/i;

/** de onde sai a imagem: thumb.jpg/capa.jpg → 1º slide ou 1º corte → vídeo pronto → vídeo original. null = ainda não tem nada */
export function fonteDaMiniatura(pasta, { arquivos = [], pecas = [], videos = [], tipo = null } = {}) {
  const candidatos = [
    ...['thumb.jpg', 'capa.jpg'].filter((n) => arquivos.includes(n)),
    ...(pecas[0]?.arquivo ? [path.join(tipo === 'carrossel' ? 'carrossel' : 'cortes', path.basename(pecas[0].arquivo))] : []),
    ...(arquivos.includes('video_editado.mp4') ? ['video_editado.mp4'] : []), ...videos,
  ];
  for (const rel of candidatos) { try { const st = fs.statSync(path.join(pasta, rel)); if (st.size) return { arq: path.join(pasta, rel), versao: Math.round(st.mtimeMs) }; } catch {} }
  return null;
}
const fazendo = new Map(); let rodando = 0; const espera = [];
function gerar(fonte, saida) {
  return new Promise((ok, falha) => {
    (async () => {
      const video = EXT_VIDEO.test(fonte), em = video ? Math.min(20, (await duracaoDe(fonte)) * 0.3) : 0;
      const p = spawn(ffmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', ...(em ? ['-ss', em.toFixed(2)] : []), '-i', fonte, '-frames:v', '1', '-vf', "scale='min(480,iw)':-2", '-q:v', '4', '-f', 'mjpeg', saida], { windowsHide: true, stdio: 'ignore' });
      p.on('error', falha); p.on('close', (c) => (c === 0 && fs.existsSync(saida) ? ok() : falha(new Error('sem miniatura'))));
    })().catch(falha);
  });
}
/** caminho do JPG (gera na primeira vez; no máximo 2 ao mesmo tempo) ou null */
export async function miniatura(id, fonte) {
  if (!fonte) return null;
  const arq = path.join(PASTA, `${id}-${fonte.versao}.jpg`);
  if (fs.existsSync(arq)) return arq;
  if (!fazendo.has(arq)) fazendo.set(arq, (async () => {
    while (rodando >= 2) await new Promise((ok) => espera.push(ok));
    rodando++;
    try {
      await fsp.mkdir(PASTA, { recursive: true });
      for (const velho of await fsp.readdir(PASTA)) if (new RegExp(`^${id}-\\d+\\.jpg`).test(velho)) await fsp.rm(path.join(PASTA, velho), { force: true }).catch(() => {});
      await gerar(fonte.arq, arq + '.tmp'); await fsp.rename(arq + '.tmp', arq);
      return arq;
    } catch { await fsp.rm(arq + '.tmp', { force: true }).catch(() => {}); return null; }
    finally { rodando--; espera.shift()?.(); fazendo.delete(arq); }
  })());
  return fazendo.get(arq);
}
