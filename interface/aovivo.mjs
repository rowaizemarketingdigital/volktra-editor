// =====================================================================================
// Rowaize Editor — LIVE AO VIVO no servidor (Cortes para Shorts)
// Liga a tela ao motor\aovivo.mjs (que grava e reconhece a fala, sem IA) e agenda os cortes durante a live:
//   POST   /api/projetos/<id>/aovivo          { link, cortesACada, modelo }  começa a gravar (a partir de agora)
//   GET    /api/projetos/<id>/aovivo          estado (gravando/encerrando/encerrada/parado/erro, minutos, fala, cortes)
//   PUT    /api/projetos/<id>/aovivo          { cortesACada, modelo }  muda a frequência dos cortes
//   DELETE /api/projetos/<id>/aovivo          para de gravar (o motor reconhece o resto e junta tudo)
//   POST   /api/projetos/<id>/aovivo/cortes   { modelo }  cortes AGORA do trecho novo (o que ainda não virou corte)
// cortesACada: 30 | 60 (minutos de live entre uma rodada e outra) | 0 (só quando pedir) | 'fim' (quando a live acabar).
// Agendamento em trabalho\aovivo-cortes.json (o motor escreve só o trabalho\aovivo.json: um arquivo por dono).
// Cada rodada: junta o que já foi gravado em ao-vivo.mp4 → pede ao Claude cortes NOVOS só do trecho [cortadoAte, falaAte].
// =====================================================================================
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';

const MIN_TRECHO = 120; // segundos de fala nova para valer uma rodada de cortes

export function criarAoVivo({ RAIZ, pastaDoProjeto, editor, log = () => {} }) {
  const procs = new Map(); // id → processo do motor
  const juntando = new Set();
  const arq = (id, nome) => path.join(pastaDoProjeto(id), 'trabalho', nome);
  const lerJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };
  const vivo = (pid) => { try { process.kill(pid, 0); return true; } catch { return false; } };
  const agenda = (id) => lerJson(arq(id, 'aovivo-cortes.json')) || { cortesACada: 30, cortadoAte: 0, rodadas: 0, modelo: '' };
  const salvarAgenda = (id, a) => fs.writeFileSync(arq(id, 'aovivo-cortes.json'), JSON.stringify(a, null, 1));

  function estado(id) {
    const e = lerJson(arq(id, 'aovivo.json'));
    if (!e) return null;
    const rodando = procs.has(id) || (e.pid && vivo(e.pid));
    // estava gravando mas o processo morreu (programa fechado no meio): parado, dá para continuar
    const status = ['gravando', 'encerrando'].includes(e.status) && !rodando ? 'parado' : e.status;
    const a = agenda(id);
    let cortes = 0; try { cortes = JSON.parse(fs.readFileSync(path.join(pastaDoProjeto(id), 'cortes', 'cortes.json'), 'utf8')).cortes.length; } catch {}
    return { ...e, status, rodando, cortesACada: a.cortesACada, cortadoAte: a.cortadoAte, rodadas: a.rodadas, ultimaRodada: a.ultimaRodada || null, cortes, juntando: juntando.has(id) };
  }
  const gravando = () => [...procs.keys()].filter((id) => estado(id)?.status === 'gravando');

  function comecar(id, { link, cortesACada = 30, modelo = '' }) {
    const pasta = pastaDoProjeto(id);
    if (!pasta || !fs.existsSync(pasta)) throw new Error('Projeto não encontrado.');
    if (procs.has(id)) throw new Error('Essa live já está sendo gravada.');
    if (!/^https?:\/\//i.test(String(link || ''))) throw new Error('Link inválido.');
    fs.mkdirSync(path.join(pasta, 'trabalho'), { recursive: true });
    // pedido: o vídeo dos cortes é o ao-vivo.mp4 (cresce a cada rodada) e a fala vem do motor (não do "Editar agora")
    const pedArq = path.join(pasta, 'pedido.json');
    const p = lerJson(pedArq) || {};
    Object.assign(p, { link: String(link), videos: ['ao-vivo.mp4'], aovivo: { inicio: p.aovivo?.inicio || new Date().toISOString() } });
    fs.writeFileSync(pedArq, JSON.stringify(p, null, 1));
    const a = agenda(id);
    salvarAgenda(id, { ...a, cortesACada: normalizarFreq(cortesACada), modelo: String(modelo || a.modelo || '') });
    const logArq = fs.openSync(arq(id, 'aovivo.log'), 'a');
    const proc = spawn(process.execPath, [path.join(RAIZ, 'motor', 'aovivo.mjs'), '--pasta', pasta, '--link', String(link)],
      { cwd: RAIZ, windowsHide: true, stdio: ['ignore', logArq, logArq] });
    procs.set(id, proc);
    proc.on('close', () => { procs.delete(id); fs.closeSync(logArq); log(`Live ${id}: gravação terminou`); verificar(id); });
    log(`Live ${id}: gravando ${link}`);
    return estado(id) || { status: 'gravando', rodando: true };
  }
  function parar(id) {
    const f = arq(id, 'aovivo-parar');
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.writeFileSync(f, '1');
    return true;
  }
  const normalizarFreq = (v) => (v === 'fim' ? 'fim' : [0, 30, 60].includes(+v) ? +v : 30);

  /** junta o que já foi gravado em ao-vivo.mp4 (o motor tem a função; roda em outro processo para não travar o servidor) */
  function juntar(id) {
    const e = estado(id);
    if (!e || e.status === 'encerrada') return Promise.resolve(); // já está completo
    juntando.add(id);
    return new Promise((ok, falha) => {
      const p = spawn(process.execPath, [path.join(RAIZ, 'motor', 'aovivo.mjs'), '--pasta', pastaDoProjeto(id), '--juntar'], { cwd: RAIZ, windowsHide: true });
      let saida = ''; p.stdout.on('data', (d) => { saida += d; });
      p.on('close', (c) => { juntando.delete(id); c === 0 ? ok() : falha(new Error(saida.trim() || 'Não consegui juntar a gravação.')); });
    });
  }

  /** uma rodada de cortes do trecho novo. forcar = pedido do usuário (aceita trecho curto) */
  async function rodadaDeCortes(id, { modelo, forcar = false } = {}) {
    const e = estado(id);
    if (!e) throw new Error('Essa pasta não é de uma live.');
    if (editor.status(id) === 'editando' || editor.status(id) === 'na-fila') throw new Error('Já tem uma rodada de cortes dessa live em andamento.');
    if (juntando.has(id)) throw new Error('Já estou preparando a gravação para os cortes.');
    const a = agenda(id);
    const de = a.cortadoAte || 0, ate = e.transcritoSeg || 0;
    if (ate - de < (forcar ? 60 : MIN_TRECHO)) throw new Error(ate <= 0 ? 'A fala ainda não foi reconhecida: espere uns minutos de live.' : `Ainda tem pouca coisa nova desde a última rodada (${Math.round((ate - de) / 60)} min). Espere mais um pouco.`);
    await juntar(id);
    const mm = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
    const noAr = e.status === 'gravando';
    const ajuste = [
      `LIVE ${noAr ? 'AO VIVO (ainda no ar)' : 'que acabou de ser gravada'}: o vídeo é ao-vivo.mp4 (${mm(e.gravadoSeg)} gravados) e a fala está no palavras.json até ${mm(ate)}.`,
      `Faça cortes NOVOS só do trecho de ${mm(de)} até ${mm(ate)} da live (o que vem antes já foi visto em rodadas anteriores; não use nada depois de ${mm(ate)}).`,
      'Quantidade "auto" = ~1 corte a cada 6 min desse trecho (os critérios da skill cortes continuam valendo; trecho morto pode ficar sem corte).',
      'Mantenha os cortes que já existem como estão; acrescente os novos no FIM da lista "cortes" do edicao.json ("video": "ao-vivo.mp4") e gere só eles',
      'com  node motor\\cortes.mjs --pasta video-' + id + ' --so N1,N2,...  (o --texto mostra a live inteira: olhe só o trecho pedido).',
    ].join('\n');
    salvarAgenda(id, { ...a, cortadoAte: ate, rodadas: (a.rodadas || 0) + 1, ultimaRodada: new Date().toISOString(), modelo: modelo ?? a.modelo });
    try { return editor.iniciar(id, ajuste, String(modelo ?? a.modelo ?? '')); }
    catch (err) { salvarAgenda(id, a); throw err; } // não começou: o trecho continua "não cortado"
  }

  /** agendamento: a cada minuto vê se é hora de uma rodada (durante a live e quando ela acaba) */
  function verificar(id) {
    const e = estado(id); if (!e) return;
    const a = agenda(id);
    // o pedido ainda não foi enviado (o usuário está marcando a webcam/escolhendo as opções): espera
    if ((lerJson(path.join(pastaDoProjeto(id), 'pedido.json')) || {}).status === 'enviando') return;
    if (editor.ocupado()) return; // um vídeo por vez: espera a fila do Claude
    const novo = (e.transcritoSeg || 0) - (a.cortadoAte || 0);
    const acabou = e.status === 'encerrada';
    const hora = (acabou && a.cortesACada !== 0 && novo >= 60) || (e.status === 'gravando' && typeof a.cortesACada === 'number' && a.cortesACada > 0 && novo >= a.cortesACada * 60);
    if (!hora) return;
    rodadaDeCortes(id, { modelo: a.modelo, forcar: acabou }).then(() => log(`Live ${id}: rodada de cortes começou`)).catch((err) => log(`Live ${id}: ${err.message}`));
  }
  const PROJ = path.join(RAIZ, 'projetos');
  setInterval(() => {
    try {
      for (const d of fs.readdirSync(PROJ, { withFileTypes: true })) {
        if (!d.isDirectory() || !d.name.startsWith('video-')) continue;
        if (fs.existsSync(path.join(PROJ, d.name, 'trabalho', 'aovivo-cortes.json'))) verificar(d.name.slice(6));
      }
    } catch {}
  }, 60_000).unref();

  async function rotas(req, res, rota, { json, lerCorpo, slug }) {
    const m = rota.match(/^\/api\/projetos\/([a-z0-9-]+)\/aovivo(\/cortes)?$/);
    if (!m) return false;
    const id = slug(m[1]);
    try {
      if (m[2]) {
        if (req.method !== 'POST') return false;
        const d = JSON.parse((await lerCorpo(req)) || '{}');
        json(res, 200, await rodadaDeCortes(id, { modelo: d.modelo, forcar: true })); return true;
      }
      if (req.method === 'GET') { json(res, 200, estado(id) || { status: null }); return true; }
      const d = req.method === 'DELETE' ? {} : JSON.parse((await lerCorpo(req)) || '{}');
      if (req.method === 'POST') { json(res, 200, comecar(id, d)); return true; }
      if (req.method === 'PUT') { const a = agenda(id); salvarAgenda(id, { ...a, cortesACada: normalizarFreq(d.cortesACada), ...(d.modelo !== undefined ? { modelo: String(d.modelo) } : {}) }); json(res, 200, estado(id)); return true; }
      if (req.method === 'DELETE') { parar(id); json(res, 200, { ok: true }); return true; }
    } catch (err) { json(res, 400, { erro: err.message }); return true; }
    return false;
  }

  return { rotas, estado, comecar, parar, ocupado: () => gravando().length > 0 || juntando.size > 0, rodadaDeCortes };
}
