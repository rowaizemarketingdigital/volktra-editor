// Módulo YouTube — rotas HTTP do servidor local (/api/youtube/* e /oauth/callback).
// Segurança da API local:
//  - o servidor só escuta em 127.0.0.1;
//  - toda chamada /api/youtube/* precisa do cabeçalho X-Volktra-Sessao com o token gerado no boot
//    (vai embutido na página; outro site não consegue ler a página nem mandar o cabeçalho sem CORS);
//  - o cabeçalho Host tem que ser localhost/127.0.0.1 (bloqueia DNS rebinding).
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { abrirBanco } from './armazem.mjs';
import { criarCofre } from './cofre.mjs';
import { criarCota } from './cota.mjs';
import { criarClienteGoogle } from './google.mjs';
import { criarOAuth, criarFluxos } from './oauth.mjs';
import { criarServico } from './servico.mjs';
import { criarIdeias, promptParecidas } from './ideias.mjs';
import { criarLives } from './lives.mjs';
import { criarPainel } from './painel.mjs';
import { criarSeo, promptSeo, lerSugestoes } from './seo.mjs';
import { criarAnalise, promptAnalise } from './analise.mjs';
import { criarUploads } from './uploads.mjs';
import { criarEngajamento, promptResposta, lerRascunho } from './engajamento.mjs';
import { escolherArquivos, escolherPasta, mostrarNoExplorer, EXT_VIDEO, EXT_THUMB } from './dialogos.mjs';
import { pastaDados } from './armazem.mjs';
import { perguntarClaude } from '../roteiro-claude.mjs';
import { ffmpeg } from '../../motor/dependencias.mjs';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { receberArquivo } from '../envio.mjs';

const PROJETOS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', 'projetos');
const ENVIOS = path.join(PROJETOS, 'youtube-envios'); // vídeos arrastados para a fila de upload são copiados para cá
const nomeSeguro = (n) => { const b = path.basename(String(n || '')).replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').trim(); return b && b !== '.' && b !== '..' ? b.slice(0, 150) : null; };
/** grava o corpo da requisição direto num arquivo (vídeos grandes não passam pela memória) */
async function gravarCorpo(req, destino) {
  await receberArquivo(req, destino);
  return destino;
}
/** vídeos prontos de "Meus vídeos": projetos\video-*\video_editado.mp4 e cada corte de projetos\video-*\cortes\.
 *  thumb = thumb.jpg feita no gerador de thumbnail (entra sozinha na fila de upload) */
function videosProntos() {
  if (!fs.existsSync(PROJETOS)) return [];
  const lista = [];
  for (const d of fs.readdirSync(PROJETOS, { withFileTypes: true })) {
    if (!d.isDirectory() || !d.name.startsWith('video-')) continue;
    const pasta = path.join(PROJETOS, d.name);
    if (fs.existsSync(path.join(pasta, 'oculto.txt'))) continue;
    let p = {}; try { p = JSON.parse(fs.readFileSync(path.join(pasta, 'pedido.json'), 'utf8')); } catch {}
    const thumb = fs.existsSync(path.join(pasta, 'thumb.jpg')) ? path.join(pasta, 'thumb.jpg') : null;
    const arq = path.join(pasta, 'video_editado.mp4');
    if (fs.existsSync(arq)) {
      const st = fs.statSync(arq);
      lista.push({ id: d.name.slice(6), titulo: p.titulo || d.name.slice(6), orientacao: p.orientacao || 'vertical', tamanho: st.size, em: st.mtime.toISOString(), arquivo: arq, pasta, thumb });
    }
    let cortes = [];
    try { cortes = JSON.parse(fs.readFileSync(path.join(pasta, 'cortes', 'cortes.json'), 'utf8')).cortes || []; } catch {}
    for (const c of cortes) {
      const f = path.join(pasta, c.arquivo);
      if (!fs.existsSync(f)) continue;
      const st = fs.statSync(f);
      lista.push({ id: `${d.name.slice(6)}--corte-${String(c.n).padStart(2, '0')}`, titulo: c.titulo || `${p.titulo || d.name} · corte ${c.n}`, orientacao: 'vertical', tamanho: st.size, em: st.mtime.toISOString(), arquivo: f, pasta, thumb: null, corte: true });
    }
  }
  return lista.sort((a, b) => b.em.localeCompare(a.em));
}

export const SESSAO = crypto.randomBytes(24).toString('hex');
const DIA = 24 * 3600_000;

export function hostLocal(req, porta) {
  const h = String(req.headers.host || '').toLowerCase();
  return h === `127.0.0.1:${porta}` || h === `localhost:${porta}`;
}
function sessaoOk(req) {
  const v = String(req.headers['x-volktra-sessao'] || '');
  return v.length === SESSAO.length && crypto.timingSafeEqual(Buffer.from(v), Buffer.from(SESSAO));
}
// abre o navegador padrão do Windows sem passar a URL por um shell (o & da URL quebraria o cmd)
function abrirNavegador(url) {
  if (process.platform === 'win32') execFile('rundll32', ['url.dll,FileProtocolHandler', url], { windowsHide: true });
  else execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}

const paginaRetorno = (ok, titulo, texto) => `<!doctype html><html lang="pt-BR"><head><meta charset="utf-8"><title>Rowaize Editor · YouTube</title>
<style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#050605;color:#f4f5f4;font-family:"Segoe UI",system-ui,sans-serif}
.c{max-width:460px;padding:36px;border:1px solid #1d231e;border-radius:16px;background:#0c0e0c;text-align:center}
.i{font-size:44px;color:${ok ? '#22F23C' : '#ff4d4d'}}h1{font-size:22px;margin:10px 0}p{color:#9aa39b;line-height:1.5}</style></head>
<body><div class="c"><div class="i">${ok ? '✔' : '✖'}</div><h1>${titulo}</h1><p>${texto}</p><p>Pode fechar esta aba e voltar ao Rowaize Editor.</p></div>
${ok ? '<script>setTimeout(()=>window.close(),2500)</script>' : ''}</body></html>`;
const escHtml = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** monta o módulo. Devolve { tratar(req, res, url) → true se a rota era dele } */
export async function criarModuloYouTube({ porta, lerCorpo, json, log = console.log }) {
  let ctx = null, erroInicio = null;
  try {
    const db = await abrirBanco();
    const cofre = criarCofre();
    const cota = criarCota(db);
    const google = criarClienteGoogle({ cota });
    const oauth = criarOAuth();
    const servico = criarServico({ db, cofre, cota, google, oauth, fluxos: criarFluxos(), redirectUri: `http://127.0.0.1:${porta}/oauth/callback`, abrirNavegador, log });
    const ideias = criarIdeias({ db, servico, cota });
    const lives = criarLives({ db, servico, cota });
    const painel = criarPainel({ db, servico, log });
    const seo = criarSeo({ db, servico, cota });
    const analise = criarAnalise({ db, servico, painel, seo });
    const uploads = criarUploads({ db, servico, cota, ffmpeg, log });
    const engajamento = criarEngajamento({ db, servico, cota });
    ctx = { db, cofre, cota, servico, ideias, lives, painel, seo, analise, uploads, engajamento };
    // fila de upload: o que estava enviando quando o app fechou continua sozinho
    setTimeout(() => uploads.iniciar().catch((e) => log('Upload: ' + e.message)), 5_000).unref();
    // sync automático do painel: confere a cada 30 min, cada canal só é baixado de novo depois de 6 h
    const syncPainel = () => painel.sincronizar().catch((e) => log('Painel: sync falhou: ' + e.message));
    setTimeout(syncPainel, 15_000).unref();
    setInterval(syncPainel, 30 * 60_000).unref();
    // limpeza diária (políticas do YouTube API Services): dados públicos de terceiros com mais de 30 dias saem do cache.
    // Antes, os vídeos salvos são atualizados (se der) para não perderem os dados.
    const limpar = async () => {
      await ideias.atualizarSalvos().catch(() => 0);
      const corte = new Date(Date.now() - 30 * DIA).toISOString();
      db.prepare('DELETE FROM search_cache WHERE created_at < ?').run(corte);
      db.prepare('DELETE FROM videos WHERE fetched_at < ?').run(corte);
      db.prepare('DELETE FROM channels WHERE fetched_at < ?').run(corte);
      db.prepare('DELETE FROM quota_ledger WHERE at_utc < ?').run(new Date(Date.now() - 90 * DIA).toISOString());
    };
    limpar().catch((e) => log('Limpeza do YouTube falhou: ' + e.message));
    setInterval(() => limpar().catch(() => {}), DIA).unref();
  } catch (e) { erroInicio = e.message; log('Área YouTube desligada: ' + e.message); }

  const erroJson = (res, e) => json(res, e.codigo === 'cotaInsuficiente' ? 429 : e.status && e.status >= 400 && e.status < 500 ? e.status : 400,
    { erro: e.message, codigo: e.codigo || null, ...(e.permissao ? { permissao: e.permissao, conexaoId: e.conexaoId } : {}) });

  /** resposta ao vivo do Claude em NDJSON (etapa / texto / fim / erro). depois(texto) transforma o texto final */
  async function claudeAoVivo(req, res, prompt, { modelo = '', chave, etapas, depois = (t) => ({ texto: t }) }) {
    let matar = null, respondeu = false;
    res.on('close', () => { if (!respondeu) matar?.(); });
    res.writeHead(200, { 'Content-Type': 'application/x-ndjson; charset=utf-8', 'Cache-Control': 'no-store' });
    const enviar = (ev) => { if (!res.writableEnded) res.write(JSON.stringify(ev) + '\n'); };
    try {
      const texto = await perguntarClaude(prompt, { modelo: String(modelo || ''), chave, aoCancelar: (f) => { matar = f; }, aoEvento: enviar, etapas });
      respondeu = true; enviar({ tipo: 'fim', ...depois(texto) });
    } catch (e) { respondeu = true; enviar({ tipo: 'erro', erro: e.message }); }
    res.end();
  }

  async function tratar(req, res, url) {
    const rota = url.pathname;

    // volta do login do Google (navegador do usuário; protegido pelo state + PKCE)
    if (rota === '/oauth/callback' && req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
      if (!ctx) return res.end(paginaRetorno(false, 'Área YouTube desligada', escHtml(erroInicio))), true;
      try {
        const c = await ctx.servico.concluirLogin({ state: url.searchParams.get('state'), code: url.searchParams.get('code'), erro: url.searchParams.get('error') });
        res.end(paginaRetorno(true, 'Canal conectado!', `<b>${escHtml(c.titulo)}</b> já aparece no Rowaize Editor.`));
      } catch (e) { res.end(paginaRetorno(false, 'Não deu para conectar', escHtml(e.message))); }
      return true;
    }

    if (!rota.startsWith('/api/youtube/')) return false;
    if (!hostLocal(req, porta) || !sessaoOk(req)) { json(res, 403, { erro: 'Acesso negado (sessão local inválida). Recarregue a página do Rowaize Editor.' }); return true; }
    if (!ctx) { json(res, 503, { erro: erroInicio }); return true; }
    const { servico, cota } = ctx;
    const corpo = async () => JSON.parse((await lerCorpo(req, 100_000)) || '{}');
    try {
      if (rota === '/api/youtube/estado' && req.method === 'GET')
        return json(res, 200, { credenciais: await servico.credenciais(), conexoes: servico.listarConexoes(), cota: cota.resumo() }), true;
      if (rota === '/api/youtube/cota' && req.method === 'GET') return json(res, 200, cota.resumo()), true;
      if (rota === '/api/youtube/credenciais' && req.method === 'POST') return json(res, 200, await servico.salvarCredenciais(await corpo())), true;
      if (rota === '/api/youtube/credenciais' && req.method === 'DELETE') return json(res, 200, await servico.apagarCredenciais()), true;
      if (rota === '/api/youtube/conectar' && req.method === 'POST') {
        const d = await corpo();
        return json(res, 200, await servico.iniciarLogin({ conexaoId: d.conexaoId || null, permissoes: Array.isArray(d.permissoes) ? d.permissoes : ['leitura'] })), true;
      }
      if (rota === '/api/youtube/testar' && req.method === 'POST') return json(res, 200, await servico.testar()), true;
      const m = rota.match(/^\/api\/youtube\/conexoes\/(c_[a-f0-9]+)$/);
      if (m && req.method === 'DELETE') return json(res, 200, { ok: await servico.removerConexao(m[1]) }), true;

      // ---------- Painel (Analytics) ----------
      if (rota === '/api/youtube/painel' && req.method === 'GET') {
        const sp = url.searchParams;
        return json(res, 200, await ctx.painel.painel({ dias: sp.get('dias'), de: sp.get('de'), ate: sp.get('ate') })), true;
      }
      // "O que está funcionando?": junta as métricas (antes de abrir a resposta: erro de permissão volta como JSON)
      // e o Claude do usuário escreve a análise ao vivo (NDJSON etapa/texto/fim/erro). Nada muda no canal.
      if (rota === '/api/youtube/painel/analise' && req.method === 'POST') {
        const d = await corpo();
        const filtro = d.de && d.ate ? { de: d.de, ate: d.ate } : { dias: d.dias };
        const dados = await ctx.analise.coletar(String(d.conexaoId || ''), filtro);
        await claudeAoVivo(req, res, promptAnalise(dados, d.pedido), { modelo: d.modelo, chave: 'yt-analise',
          etapas: { pensando: 'Procurando os padrões nos seus vídeos...', escrevendo: 'Escrevendo a análise...' },
          depois: (t) => ({ texto: t, base: { canal: dados.canal.titulo, de: dados.periodo.de, ate: dados.periodo.ate, videos: dados.videos.length, ultimos: dados.ultimos.length } }) });
        return true;
      }
      if (rota === '/api/youtube/painel/atualizar' && req.method === 'POST') return json(res, 200, { resultado: await ctx.painel.sincronizar({ forcar: true }) }), true;

      // ---------- Upload ----------
      const { uploads, seo } = ctx;
      if (rota === '/api/youtube/uploads' && req.method === 'GET') return json(res, 200, { itens: uploads.listar() }), true;
      if (rota === '/api/youtube/uploads/projetos' && req.method === 'GET') return json(res, 200, videosProntos().map(({ arquivo, pasta, thumb, ...r }) => ({ ...r, temThumb: !!thumb }))), true;
      if (rota === '/api/youtube/uploads/projetos' && req.method === 'POST') {
        const d = await corpo();
        const escolhidos = videosProntos().filter((p) => (d.ids || []).includes(p.id));
        const projetos = Object.fromEntries(escolhidos.map((p) => [p.arquivo, p]));
        const ids = uploads.adicionar(escolhidos.map((p) => p.arquivo), { conexaoId: d.conexaoId || null, projetos });
        // thumbnail feita no gerador (thumb.jpg do projeto) já entra junto
        for (const [i, p] of escolhidos.entries()) {
          if (!p.thumb || !ids[i]) continue;
          if (!uploads.linha(ids[i])?.thumb_path) await uploads.definirThumb(ids[i], p.thumb).catch(() => {});
        }
        return json(res, 200, { ids }), true;
      }
      if (rota === '/api/youtube/uploads/escolher' && req.method === 'POST') {
        const d = await corpo();
        const arquivos = d.modo === 'pasta' ? await escolherPasta() : await escolherArquivos({ tipo: 'video' });
        return json(res, 200, { ids: uploads.adicionar(arquivos, { conexaoId: d.conexaoId || null }) }), true;
      }
      if (rota === '/api/youtube/uploads/arquivo' && req.method === 'PUT') {
        const nome = nomeSeguro(url.searchParams.get('nome'));
        if (!nome || !EXT_VIDEO.includes(path.extname(nome).toLowerCase())) return json(res, 400, { erro: 'Envie um vídeo (MP4, MOV, MKV, WEBM...).' }), true;
        fs.mkdirSync(ENVIOS, { recursive: true });
        let destino = path.join(ENVIOS, nome), n = 2;
        while (fs.existsSync(destino)) destino = path.join(ENVIOS, path.basename(nome, path.extname(nome)) + '-' + n++ + path.extname(nome));
        await gravarCorpo(req, destino);
        return json(res, 200, { ids: uploads.adicionar([destino], { conexaoId: url.searchParams.get('conexaoId') || null }) }), true;
      }
      const mu = rota.match(/^\/api\/youtube\/uploads\/(u_[a-f0-9]+)(?:\/([a-z-]+))?$/);
      if (mu) {
        const [, id, acao] = mu;
        if (!acao && req.method === 'PUT') return json(res, 200, uploads.atualizar(id, await corpo())), true;
        if (!acao && req.method === 'DELETE') return json(res, 200, { ok: await uploads.remover(id) }), true;
        if (acao === 'enfileirar' && req.method === 'POST') return json(res, 200, uploads.enfileirar(id)), true;
        if (acao === 'pausar' && req.method === 'POST') return json(res, 200, uploads.pausar(id)), true;
        if (acao === 'abrir' && req.method === 'POST') { const r = uploads.linha(id); if (r) mostrarNoExplorer(r.file_path); return json(res, 200, { ok: !!r }), true; }
        if (acao === 'thumb-escolher' && req.method === 'POST') {
          const [img] = await escolherArquivos({ tipo: 'thumb', varios: false });
          return json(res, 200, img ? await uploads.definirThumb(id, img) : uploads.publico(uploads.linha(id))), true;
        }
        if (acao === 'thumb' && req.method === 'PUT') {
          const nome = nomeSeguro(url.searchParams.get('nome'));
          if (!nome || !EXT_THUMB.includes(path.extname(nome).toLowerCase())) return json(res, 400, { erro: 'Envie uma imagem (JPG ou PNG).' }), true;
          const pasta = path.join(pastaDados(), 'thumbs'); fs.mkdirSync(pasta, { recursive: true });
          const destino = await gravarCorpo(req, path.join(pasta, id + '-' + nome));
          return json(res, 200, await uploads.definirThumb(id, destino)), true;
        }
        if (acao === 'thumb' && req.method === 'DELETE') return json(res, 200, await uploads.definirThumb(id, null)), true;
        if (acao === 'thumb' && req.method === 'GET') {
          const r = uploads.linha(id);
          if (!r?.thumb_path || !fs.existsSync(r.thumb_path)) { res.writeHead(404); res.end(); return true; }
          const tipos = { '.png': 'image/png', '.webp': 'image/webp', '.bmp': 'image/bmp' };
          res.writeHead(200, { 'Content-Type': tipos[path.extname(r.thumb_path).toLowerCase()] || 'image/jpeg', 'Cache-Control': 'no-store' });
          { const st = fs.createReadStream(r.thumb_path); st.pipe(res); res.on('close', () => st.destroy()); } return true;
        }
        if (acao === 'sugerir' && req.method === 'POST') {
          const d = await corpo();
          await claudeAoVivo(req, res, promptSeo({ ...uploads.contexto(id), pedido: d.pedido }), { modelo: d.modelo, chave: 'yt-seo',
            etapas: { pensando: 'Lendo o roteiro do vídeo...', escrevendo: 'Escrevendo títulos e descrições...' }, depois: (t) => ({ opcoes: lerSugestoes(t) }) });
          return true;
        }
      }

      // ---------- SEO (vídeos já publicados) ----------
      if (rota === '/api/youtube/categorias' && req.method === 'GET') return json(res, 200, await seo.categorias()), true;
      if (rota === '/api/youtube/seo/videos' && req.method === 'GET')
        return json(res, 200, await seo.listar(url.searchParams.get('conexao'), url.searchParams.get('pagina') || '')), true;
      const mv = rota.match(/^\/api\/youtube\/seo\/videos\/([A-Za-z0-9_-]{6,20})$/);
      if (mv && req.method === 'PUT') { const d = await corpo(); return json(res, 200, await seo.salvar(d.conexaoId, mv[1], d)), true; }
      if (rota === '/api/youtube/seo/sugerir' && req.method === 'POST') {
        const d = await corpo();
        const c = d.contexto || {};
        await claudeAoVivo(req, res, promptSeo({ titulo: c.titulo, descricao: c.descricao, tags: c.tags, views: c.views, formato: c.formato, pedido: d.pedido }), { modelo: d.modelo, chave: 'yt-seo',
          etapas: { pensando: 'Analisando o vídeo...', escrevendo: 'Escrevendo títulos e descrições...' }, depois: (t) => ({ opcoes: lerSugestoes(t) }) });
        return true;
      }

      // ---------- Engajamento (comentários) ----------
      // Responder: UM comentário por vez e só com { confirmado: true } (a tela confirma mostrando os 50 créditos).
      const { engajamento } = ctx;
      if (rota === '/api/youtube/comentarios' && req.method === 'GET') {
        const sp = url.searchParams;
        return json(res, 200, await engajamento.listar(sp.get('conexao'), { pagina: sp.get('pagina') || '', filtro: sp.get('filtro') || 'sem-resposta', videoId: sp.get('video') || '' })), true;
      }
      const mc = rota.match(/^\/api\/youtube\/comentarios\/([A-Za-z0-9_-]{10,80})\/(respostas|responder|sugerir)$/);
      if (mc) {
        const [, threadId, acao] = mc;
        if (acao === 'respostas' && req.method === 'GET') return json(res, 200, await engajamento.respostas(url.searchParams.get('conexao'), threadId)), true;
        if (acao === 'responder' && req.method === 'POST') { const d = await corpo(); return json(res, 200, await engajamento.responder(d.conexaoId, threadId, { texto: d.texto, confirmado: d.confirmado })), true; }
        if (acao === 'sugerir' && req.method === 'POST') {
          const d = await corpo();
          const c = engajamento.contexto(threadId);
          if (!c) return json(res, 404, { erro: 'Comentário não encontrado. Recarregue a lista.' }), true;
          const canal = servico.listarConexoes().find((x) => x.id === d.conexaoId)?.titulo || '';
          await claudeAoVivo(req, res, promptResposta({ ...c, canal, tom: d.tom, pedido: d.pedido }), { modelo: d.modelo, chave: 'yt-comentario',
            etapas: { pensando: 'Lendo o comentário...', escrevendo: 'Escrevendo o rascunho...' }, depois: (t) => ({ texto: lerRascunho(t) }) });
          return true;
        }
      }

      // ---------- Lives (só API key): transmissões ao vivo, das mais assistidas para as menos ----------
      if (rota === '/api/youtube/lives/buscar' && req.method === 'POST') return json(res, 200, await ctx.lives.buscar(await corpo())), true;

      // ---------- Ideias (só API key) ----------
      const { ideias } = ctx;
      if (rota === '/api/youtube/ideias/buscar' && req.method === 'POST') return json(res, 200, await ideias.buscar(await corpo())), true;
      if (rota === '/api/youtube/ideias/recentes' && req.method === 'GET') return json(res, 200, ideias.recentes()), true;
      if (rota === '/api/youtube/ideias/salvos' && req.method === 'GET') return json(res, 200, await ideias.listarSalvos()), true;
      if (rota === '/api/youtube/ideias/salvos' && req.method === 'POST') { const d = await corpo(); return json(res, 200, { ok: ideias.salvar(String(d.videoId || ''), d.nota || '') }), true; }
      if (rota === '/api/youtube/ideias/canais' && req.method === 'GET') return json(res, 200, ideias.canaisEmAlta({ minimo: Number(url.searchParams.get('minimo')) || 2 })), true;
      const ms = rota.match(/^\/api\/youtube\/ideias\/salvos\/([A-Za-z0-9_-]{6,20})$/);
      if (ms && req.method === 'DELETE') return json(res, 200, { ok: ideias.tirarSalvo(ms[1]) }), true;
      if (ms && req.method === 'PUT') { const d = await corpo(); return json(res, 200, { ok: ideias.anotar(ms[1], d.nota || '') }), true; }
      // "Gerar ideias parecidas": manda título/descrição pro Claude do usuário; resposta ao vivo em NDJSON (etapa/texto/fim/erro)
      if (rota === '/api/youtube/ideias/parecidas' && req.method === 'POST') {
        const d = await corpo();
        const v = ideias.video(String(d.videoId || ''));
        if (!v) return json(res, 404, { erro: 'Vídeo não encontrado no cache. Busque de novo.' }), true;
        await claudeAoVivo(req, res, promptParecidas(v, d.extra), { modelo: d.modelo, chave: 'yt-ideias',
          etapas: { pensando: 'Entendendo por que o vídeo funcionou...', escrevendo: 'Escrevendo as ideias...' } });
        return true;
      }
      json(res, 404, { erro: 'Rota não encontrada.' });
    } catch (e) { erroJson(res, e); }
    return true;
  }
  return { tratar, contexto: () => ctx };
}
