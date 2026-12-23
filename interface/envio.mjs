// =====================================================================================
// Rowaize Editor — ENVIO DE ARQUIVOS (usado por todas as rotas que recebem um arquivo da tela)
//   receberArquivo(req, destino)     grava o corpo em <destino>.parcial e só troca pelo nome certo quando chegou INTEIRO.
//                                    Envio que cai no meio: fecha e apaga o .parcial (senão o Windows prende a pasta).
//   nomesDoPedido(arquivos)          nome final de cada arquivo do pedido: nome repetido ganha -2, -3… e nome de resultado
//                                    do programa (video_editado.mp4, juntado.mp4) ganha "original-" na frente
//   faltam(pasta, pedido)            arquivos do pedido que ainda não chegaram (botão "Continuar envio" de Meus vídeos)
// =====================================================================================
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';
import { Transform } from 'node:stream';

export async function receberArquivo(req, destino, { limite = 0, msgLimite = 'Arquivo grande demais.' } = {}) {
  const temp = destino + '.parcial', esperado = Number(req.headers['content-length']);
  let tam = 0;
  const conta = new Transform({ transform(p, _c, ok) { tam += p.length; ok(limite && tam > limite ? new Error(msgLimite) : null, p); } });
  try {
    await pipeline(req, conta, fs.createWriteStream(temp));
    if (Number.isFinite(esperado) && tam !== esperado) throw new Error('O arquivo não chegou inteiro. Envie de novo.');
    await fsp.rename(temp, destino);
  } catch (e) {
    await fsp.rm(temp, { force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
    if (e.code === 'ERR_STREAM_PREMATURE_CLOSE' || e.code === 'ECONNRESET') throw new Error('O envio foi interrompido.');
    throw e;
  }
  return tam;
}

// nomes que o programa grava na pasta do vídeo: um original com esse nome contaria como vídeo pronto (e seria apagado na edição)
const DO_PROGRAMA = /^(video_editado|juntado)\./i;
export const TIPOS_ARQUIVO = ['video', 'narracao', 'voz', 'material', 'apresentador', 'webcam']; // voz = áudio de um personagem (várias vozes)
export const subDoTipo = (tipo) => (tipo === 'material' ? 'materiais' : tipo === 'apresentador' ? 'materiais/apresentador' : tipo === 'voz' ? 'vozes' : '');

export function nomeLivre(nome, usado) {
  let n = DO_PROGRAMA.test(nome) ? 'original-' + nome : nome;
  const ext = path.extname(n), base = n.slice(0, n.length - ext.length);
  for (let i = 2; usado(n.toLowerCase()); i++) n = `${base}-${i}${ext}`;
  return n;
}

/** [{ tipo, nome, tamanho }] → os mesmos com "salvo" (nome no disco, dentro da pasta do tipo) */
export function nomesDoPedido(arquivos, nomeSeguro) {
  const usados = new Set(), out = [];
  for (const a of (Array.isArray(arquivos) ? arquivos : []).slice(0, 300)) {
    let nome = nomeSeguro(a?.nome);
    if (!nome || !TIPOS_ARQUIVO.includes(a.tipo)) continue;
    if (a.tipo === 'webcam' && !nome.startsWith('webcam')) nome = 'webcam-' + nome;
    const sub = subDoTipo(a.tipo), salvo = nomeLivre(nome, (n) => usados.has(`${sub}/${n}`));
    usados.add(`${sub}/${salvo.toLowerCase()}`);
    out.push({ tipo: a.tipo, nome: String(a.nome).slice(0, 200), salvo, tamanho: Math.max(0, Math.round(+a.tamanho || 0)), ...(a.tipo === 'voz' && Number.isInteger(a.quem) ? { quem: a.quem } : {}) });
  }
  return out;
}

export function chegou(pasta, a) {
  try { return fs.statSync(path.join(pasta, subDoTipo(a.tipo), a.salvo)).size === a.tamanho; } catch { return false; }
}
export const faltam = (pasta, pedido) => (Array.isArray(pedido?.arquivos) ? pedido.arquivos : []).filter((a) => !chegou(pasta, a));

/** anota no pedido um arquivo que chegou */
export function anotar(pedido, tipo, salvo) {
  const junta = (campo, v) => { pedido[campo] = pedido[campo] || []; if (!pedido[campo].includes(v)) pedido[campo].push(v); };
  if (tipo === 'video') {
    junta('videos', salvo);
    // a ordem dos vídeos é a do formulário, mesmo quando o envio foi retomado
    const ordem = (pedido.arquivos || []).filter((a) => a.tipo === 'video').map((a) => a.salvo);
    if (ordem.length) pedido.videos.sort((a, b) => (ordem.indexOf(a) + 1 || 1e9) - (ordem.indexOf(b) + 1 || 1e9));
  } else if (tipo === 'apresentador') junta('apresentador', 'materiais/apresentador/' + salvo);
  else if (tipo === 'material') junta('materiais', 'materiais/' + salvo);
  else if (tipo === 'voz') { // vai para o personagem escolhido na tela (sem dono: o personagens.mjs descobre pela fala)
    const lista = pedido.arquivos || [], vozes = pedido.personagens; if (!vozes) return;
    const alvo = vozes.lista[lista.find((a) => a.tipo === 'voz' && a.salvo === salvo)?.quem], dono = alvo ? (alvo.arquivos ||= []) : (vozes.semDono ||= []);
    if (!dono.includes('vozes/' + salvo)) dono.push('vozes/' + salvo);
    const ordem = lista.filter((a) => a.tipo === 'voz').map((a) => 'vozes/' + a.salvo); dono.sort((a, b) => ordem.indexOf(a) - ordem.indexOf(b));
  } else if (tipo === 'webcam') pedido.webcam = { modo: 'acompanhar', ...(pedido.webcam || {}), arquivo: salvo };
  else pedido.narracao = salvo;
}
