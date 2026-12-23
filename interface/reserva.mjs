// =====================================================================================
// Rowaize Editor — CÓPIA DE ANTES dos editores da tela (linha do tempo e cenas)
// "Aplicar e gerar" muda o edicao.json (e o vídeo sem pausas) antes de o vídeo novo existir. Se a geração falhar, for cancelada
// ou o programa fechar no meio, tudo volta ao que era: o edicao.json sempre combina com o vídeo pronto.
//   guardar(P, arquivos)  copia para trabalho\reserva-editor\ (arquivo que não existe fica anotado: some de novo na volta)
//   marcar(P)             anota como ficou o edicao.json novo (só para a volta depois de o programa fechar no meio)
//   voltar(P)             devolve tudo · descartar(P) = deu certo, apaga a cópia
//   voltarPendentes(PROJETOS)  ao abrir o programa: devolve o que ficou no meio, se ninguém mexeu no edicao.json depois
// =====================================================================================
import fs from 'node:fs';
import path from 'node:path';

const pastaDe = (P) => path.join(P, 'trabalho', 'reserva-editor');
const nomeNaReserva = (rel) => rel.replace(/[\\/]/g, '__');
const dorme = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
/** o Windows segura por um instante o arquivo que um programa acabou de largar: tenta de novo */
function insistir(f) { for (let i = 0; ; i++) { try { return f(); } catch (e) { if (i >= 10 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code)) throw e; dorme(200); } } }

export function guardar(P, arquivos) {
  const R = pastaDe(P);
  fs.rmSync(R, { recursive: true, force: true }); fs.mkdirSync(R, { recursive: true });
  const lista = arquivos.map((rel) => {
    const de = path.join(P, rel), para = path.join(R, nomeNaReserva(rel));
    if (!fs.existsSync(de)) return { rel, tinha: false };
    // vídeo: ligação (não gasta espaço nem tempo). O motor grava o novo em outro arquivo e troca o nome, então o antigo fica inteiro
    if (/\.mp4$/i.test(rel)) { try { fs.linkSync(de, para); } catch { fs.copyFileSync(de, para); } } else fs.copyFileSync(de, para);
    return { rel, tinha: true };
  });
  fs.writeFileSync(path.join(R, 'lista.json'), JSON.stringify({ pid: process.pid, arquivos: lista }));
}
export function marcar(P) { fs.copyFileSync(path.join(P, 'edicao.json'), path.join(pastaDe(P), 'novo-edicao.json')); }
export function descartar(P) { try { fs.rmSync(pastaDe(P), { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); } catch {} }

/** devolve os arquivos de antes; false = algum não voltou (a cópia fica guardada) */
export function voltar(P) {
  const R = pastaDe(P); let lista, ok = true;
  try { lista = JSON.parse(fs.readFileSync(path.join(R, 'lista.json'), 'utf8')).arquivos; } catch { return false; }
  for (const { rel, tinha } of lista) {
    const alvo = path.join(P, rel), copia = path.join(R, nomeNaReserva(rel));
    try {
      if (!tinha) insistir(() => fs.rmSync(alvo, { force: true }));
      else if (fs.existsSync(copia)) insistir(() => fs.renameSync(copia, alvo));
    } catch { ok = false; }
  }
  if (ok) descartar(P);
  return ok;
}
export function voltarPendentes(PROJETOS, log = () => {}) {
  let pastas = []; try { pastas = fs.readdirSync(PROJETOS).filter((n) => n.startsWith('video-')); } catch {}
  for (const n of pastas) {
    const P = path.join(PROJETOS, n), R = pastaDe(P);
    if (!fs.existsSync(R)) continue;
    try { // outro Rowaize Editor aberto está gerando esse vídeo agora: não mexe
      const { pid } = JSON.parse(fs.readFileSync(path.join(R, 'lista.json'), 'utf8'));
      if (pid && pid !== process.pid) { process.kill(pid, 0); continue; }
    } catch {}
    try {
      const igual = fs.readFileSync(path.join(P, 'edicao.json'), 'utf8') === fs.readFileSync(path.join(R, 'novo-edicao.json'), 'utf8');
      if (igual) { if (voltar(P)) log(`${n}: a geração do editor tinha parado no meio; voltei ao que era antes.`); } else descartar(P);
    } catch { descartar(P); }
  }
}
/** encerra um programa e tudo que ele abriu (ffmpeg, navegador escondido) */
export function encerrar(proc, spawn) {
  if (!proc?.pid) return;
  if (process.platform === 'win32') { try { spawn('taskkill', ['/pid', String(proc.pid), '/T', '/F'], { windowsHide: true }).on('error', () => proc.kill()); return; } catch {} }
  try { proc.kill('SIGTERM'); } catch {}
}
