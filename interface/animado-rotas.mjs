// =====================================================================================
// Rowaize Editor — rotas dos VÍDEOS ANIMADOS já prontos:
//   · menu "Gerar cortes de vídeos horizontais animados": lista os animados deitados, cria o projeto de cortes em pé
//     (pedido.json tipo "cortes" + "animado") e mostra uma prévia do quadro em pé (motor\cortes-animado.mjs, motor\animado.mjs)
//   · menu Thumbnail → "📸 Foto do motor": um quadro limpo desenhado de novo pelo motor (sem legenda/textos, expressão escolhida)
// Rotas:
//   GET  /api/animados/horizontais                 [{ id, titulo, duracao, capa }]
//   POST /api/animados/cortes   { origem, modo (separados|melhores), quantidade, duracaoCorte, chamadaFinal, roteiro, revisar, zoomVertical } → { id, pasta }
//   GET  /api/animados/<id>/previa-vertical?t=&zoom=     JPEG (o quadro desenhado em pé)
//   GET  /api/animados/<id>/foto?t=&expr=&olhar=1&aproximar=&textos=1   JPEG (foto para a thumbnail, 1920x1080 ou 1080x1920)
// =====================================================================================
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { atrasoMarca } from '../motor/cortes-animado.mjs';
import { duracaoDe } from './duracoes.mjs';

const EXPRESSOES = ['feliz', 'assustado', 'bravo', 'decidido', 'preocupado', 'cansado'];
const lerJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return null; } };

export function criarRotasAnimado({ RAIZ, PROJETOS, pastaDoProjeto, slug, ffmpeg }) {
  let ocupado = 0; // desenhos do motor rodando agora (cada um abre um navegador escondido)

  /** projeto animado pronto (edicao.json tipo animado + vídeo gerado) */
  function animado(id) {
    const pasta = pastaDoProjeto(id); if (!pasta) return null;
    const cfg = lerJson(path.join(pasta, 'edicao.json'));
    if (cfg?.tipo !== 'animado') return null;
    const pronto = path.join(pasta, cfg.saida || 'video_editado.mp4');
    return fs.existsSync(pronto) ? { pasta, cfg, pronto, horizontal: cfg.orientacao === 'horizontal' } : null;
  }
  /** roda o animado.mjs e devolve o arquivo de imagem que ele gravou */
  function desenhar(pasta, args, arqSaida) {
    return new Promise((ok, falha) => {
      if (ocupado >= 2) return falha(Object.assign(new Error('O motor já está desenhando outras imagens. Espere uns segundos e tente de novo.'), { status: 429 }));
      ocupado++;
      const p = spawn(process.execPath, [path.join(RAIZ, 'motor', 'animado.mjs'), '--pasta', pasta, ...args], { windowsHide: true, cwd: RAIZ });
      let saida = ''; p.stdout.on('data', (d) => { saida += d; }); p.stderr.on('data', (d) => { saida += d; });
      const limite = setTimeout(() => p.kill(), 4 * 60_000);
      p.on('close', (c) => {
        clearTimeout(limite); ocupado--;
        if (c === 0 && fs.existsSync(arqSaida)) ok(arqSaida);
        else falha(new Error('O motor não conseguiu desenhar: ' + saida.trim().split('\n').slice(-2).join(' ').slice(0, 300)));
      });
    });
  }
  async function enviarJpeg(res, arq) {
    const b = await fsp.readFile(arq); await fsp.rm(arq, { force: true }).catch(() => {});
    res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Content-Length': b.length, 'Cache-Control': 'no-store' }); res.end(b);
  }

  async function rotas(req, res, rota, url, { json, lerCorpo }) {
    // ---- lista dos animados deitados (prontos) ----
    if (rota === '/api/animados/horizontais' && req.method === 'GET') {
      const lista = [];
      await Promise.all((fs.existsSync(PROJETOS) ? fs.readdirSync(PROJETOS) : []).map(async (nome) => {
        if (!nome.startsWith('video-') || fs.existsSync(path.join(PROJETOS, nome, 'oculto.txt'))) return;
        const id = nome.slice(6), a = animado(id);
        if (!a?.horizontal) return;
        const ped = lerJson(path.join(a.pasta, 'pedido.json')) || {};
        const capa = fs.existsSync(path.join(a.pasta, 'thumb.jpg')) ? `/projetos/${id}/arq/thumb.jpg` : null;
        lista.push({ id, titulo: ped.titulo || id, duracao: Math.round(await duracaoDe(a.pronto)), capa, video: `/projetos/${id}/arq/${a.cfg.saida || 'video_editado.mp4'}`, mudado: fs.statSync(a.pronto).mtimeMs });
      }));
      lista.sort((x, y) => y.mudado - x.mudado);
      return json(res, 200, lista), true;
    }

    // ---- cria o projeto de cortes em pé ----
    if (rota === '/api/animados/cortes' && req.method === 'POST') {
      const d = JSON.parse(await lerCorpo(req));
      const origem = slug(d.origem), a = origem && animado(origem);
      if (!a) return json(res, 400, { erro: 'Escolha um vídeo animado que já esteja pronto.' }), true;
      if (!a.horizontal) return json(res, 400, { erro: 'Esse vídeo animado já é em pé (vertical): não precisa de corte vertical.' }), true;
      let id = slug(`${origem}-cortes`), k = 2;
      while (fs.existsSync(pastaDoProjeto(id))) id = slug(`${origem}-cortes-${k++}`);
      const pasta = pastaDoProjeto(id), ped0 = lerJson(path.join(a.pasta, 'pedido.json')) || {};
      await fsp.mkdir(path.join(pasta, 'trabalho'), { recursive: true });
      const zoom = Math.min(3.2, Math.max(1, +d.zoomVertical || 2.2));
      // "melhores" = MELHORES MOMENTOS: cada corte junta vários trechos do vídeo inteiro ("trechos" no edicao.json); quantidade 1–3 vídeos
      const melhores = d.modo === 'melhores';
      const pedido = {
        titulo: `Cortes em pé — ${ped0.titulo || origem}`, id, formato: 'cortes', tipo: 'cortes', orientacao: 'vertical',
        animado: `video-${origem}`, zoomVertical: zoom,
        roteiro: String(d.roteiro || '').trim() || (melhores ? 'Junte os momentos mais fortes do vídeo inteiro num Short só.' : 'Escolha os melhores momentos do vídeo animado.'),
        modo: melhores ? 'melhores' : 'separados',
        musica: null, plataformas: ['youtube', 'instagram', 'tiktok'],
        legenda: ped0.legenda && typeof ped0.legenda === 'object' ? { ...ped0.legenda, y: null, tamanho: 100 } : { ativa: true },
        quantidade: melhores ? (['1', '2', '3'].includes(String(d.quantidade)) ? String(d.quantidade) : '1')
          : ['auto', '3', '5', '8', '10', '15'].includes(String(d.quantidade)) ? String(d.quantidade) : 'auto',
        duracaoCorte: melhores ? (['30', '60', '90'].includes(String(d.duracaoCorte)) ? String(d.duracaoCorte) : '60')
          : ['auto', '30', '45', '60', '90'].includes(String(d.duracaoCorte)) ? String(d.duracaoCorte) : 'auto',
        chat: false, revisar: d.revisar !== false, seguirRosto: false, enxugar: 'nao',
        chamadaFinal: String(d.chamadaFinal || ''),
        ...(ped0.marca !== undefined ? { marca: ped0.marca } : {}),
        videos: [], narracao: null, status: 'pronto', criadoEm: new Date().toISOString(),
      };
      await fsp.writeFile(path.join(pasta, 'pedido.json'), JSON.stringify(pedido, null, 1), 'utf8');
      await fsp.writeFile(path.join(pasta, 'roteiro.txt'), pedido.roteiro, 'utf8');
      return json(res, 201, { id, pasta: `projetos\\video-${id}`, titulo: pedido.titulo }), true;
    }

    // ---- prévia do quadro em pé / foto para a thumbnail ----
    const m = rota.match(/^\/api\/animados\/([a-z0-9-]+)\/(previa-vertical|foto)$/);
    if (m && req.method === 'GET') {
      const a = animado(m[1]);
      if (!a) return json(res, 404, { erro: 'Esse projeto não é um vídeo animado pronto.' }), true;
      // t = segundo do vídeo PRONTO (o que a tela mostra); a abertura da marca não existe no desenho do motor
      const t = Math.max(0, (+url.searchParams.get('t') || 0) - atrasoMarca(a.pasta)), marca = Date.now().toString(36);
      try {
        if (m[2] === 'previa-vertical') {
          if (!a.horizontal) return json(res, 400, { erro: 'Esse vídeo já é em pé.' }), true;
          const zoom = Math.min(3.2, Math.max(1, +url.searchParams.get('zoom') || 2.2));
          const rel = `trabalho/previa-vertical-${marca}.jpg`;
          await enviarJpeg(res, await desenhar(a.pasta, ['--orientacao', 'vertical', '--zoom-vertical', String(zoom), '--foto', String(t), '--com-textos', '--saida', rel], path.join(a.pasta, rel)));
        } else {
          const expr = EXPRESSOES.includes(url.searchParams.get('expr')) ? url.searchParams.get('expr') : null;
          const ap = Math.min(3, Math.max(1, +url.searchParams.get('aproximar') || 1)), rel = `trabalho/foto-${marca}.jpg`;
          const args = ['--foto', String(t), '--saida', rel, '--aproximar', String(ap)];
          if (expr) args.push('--expr', expr);
          if (url.searchParams.get('olhar') === '1') args.push('--olhar');
          if (url.searchParams.get('textos') === '1') args.push('--com-textos');
          await enviarJpeg(res, await desenhar(a.pasta, args, path.join(a.pasta, rel)));
        }
      } catch (e) { return json(res, e.status || 500, { erro: e.message }), true; }
      return true;
    }
    return false;
  }
  return { rotas, EXPRESSOES };
}
