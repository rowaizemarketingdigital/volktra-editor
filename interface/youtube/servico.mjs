// Módulo YouTube — conexões (canais), credenciais e tokens.
// Cada login vira uma "conexão" (connection_id) ligada ao channel_id de channels.list?mine=true.
// Credenciais (API key, Client ID/Secret) e refresh tokens ficam SÓ no cofre; o access token fica só em memória.
// O front nunca recebe nenhum desses valores.
import crypto from 'node:crypto';
import { ESCOPOS, ESCOPO_PARA, urlDeLogin } from './oauth.mjs';
import { ErroGoogle } from './google.mjs';

const agoraISO = () => new Date().toISOString();
const mascarar = (s) => (s ? s.slice(0, 6) + '…' + s.slice(-4) : '');

export function criarServico({ db, cofre, cota, google, oauth, fluxos, redirectUri, abrirNavegador = () => {}, log = () => {} }) {
  const acessos = new Map(); // conexaoId → { token, expira }
  const renovando = new Map();

  const lerCred = async () => (await cofre.ler('credenciais')) || {};
  const linha = (id) => db.prepare('SELECT * FROM connections WHERE id = ?').get(id);
  const publico = (c) => c && ({
    id: c.id, canalId: c.channel_id, titulo: c.title, avatar: c.avatar_url, status: c.status, criadoEm: c.created_at,
    permissoes: String(c.scopes || '').split(' ').filter(Boolean).map((s) => ESCOPO_PARA[s]).filter(Boolean),
  });

  async function credenciais() {
    const c = await lerCred();
    return { apiKey: !!c.apiKey, apiKeyMascara: mascarar(c.apiKey), oauth: !!(c.clientId && c.clientSecret), clientIdMascara: mascarar(c.clientId), redirectUri };
  }
  async function salvarCredenciais({ apiKey, clientId, clientSecret }) {
    const c = await lerCred();
    const limpa = (v) => String(v ?? '').trim();
    if (limpa(apiKey)) {
      if (!/^[A-Za-z0-9_-]{30,60}$/.test(limpa(apiKey))) throw new Error('Essa API key não parece certa (normalmente começa com "AIza" e tem 39 caracteres).');
      c.apiKey = limpa(apiKey);
    }
    if (limpa(clientId)) {
      if (!/\.apps\.googleusercontent\.com$/.test(limpa(clientId))) throw new Error('O Client ID termina com ".apps.googleusercontent.com". Confira se copiou inteiro.');
      if (c.clientId && c.clientId !== limpa(clientId)) acessos.clear(); // outro cliente OAuth: tokens antigos não servem
      c.clientId = limpa(clientId);
    }
    if (limpa(clientSecret)) c.clientSecret = limpa(clientSecret);
    await cofre.gravar('credenciais', c);
    return credenciais();
  }
  async function apagarCredenciais() { await cofre.apagar('credenciais'); acessos.clear(); return credenciais(); }

  function listarConexoes() { return db.prepare('SELECT * FROM connections ORDER BY created_at').all().map(publico); }

  /** começa o login no Google. conexaoId = dar mais permissão/reconectar um canal que já existe */
  async function iniciarLogin({ conexaoId = null, permissoes = ['leitura'] } = {}) {
    const c = await lerCred();
    if (!c.clientId || !c.clientSecret) throw new Error('Cadastre o Client ID e o Client Secret primeiro (passo 5).');
    const atual = conexaoId ? linha(conexaoId) : null;
    if (conexaoId && !atual) throw new Error('Conexão não encontrada.');
    const pedidas = permissoes.map((p) => ESCOPOS[p]).filter(Boolean);
    const escopos = [...new Set([ESCOPOS.leitura, ...String(atual?.scopes || '').split(' ').filter(Boolean), ...pedidas])];
    const { state, pkce } = fluxos.novo({ conexaoId, escopos });
    const url = urlDeLogin({ clientId: c.clientId, redirectUri, escopos, state, desafio: pkce.desafio });
    abrirNavegador(url);
    return { url };
  }

  /** volta do Google em /oauth/callback */
  async function concluirLogin({ state, code, erro }) {
    const fluxo = fluxos.tirar(state);
    if (!fluxo) throw new Error('Este link de login expirou ou já foi usado. Volte ao Rowaize Editor e clique em conectar de novo.');
    if (erro) throw new Error(erro === 'access_denied' ? 'Você cancelou o login (ou não liberou as permissões).' : `O Google recusou o login (${erro}).`);
    if (!code) throw new Error('O Google não mandou o código de login.');
    const c = await lerCred();
    const tok = await oauth.trocarCodigo({ clientId: c.clientId, clientSecret: c.clientSecret, code, verificador: fluxo.pkce.verificador, redirectUri });
    const escoposDados = String(tok.scope || fluxo.escopos.join(' '));
    if (!escoposDados.includes(ESCOPOS.leitura)) throw new Error('Faltou marcar a permissão de ver o canal do YouTube na tela do Google. Tente de novo e deixe todas marcadas.');
    const r = await google.chamar('channels.list', { part: 'snippet', mine: 'true' }, { token: tok.access_token });
    const canal = r.items?.[0];
    if (!canal) throw new Error('Essa conta do Google não tem canal no YouTube (ou você escolheu a conta errada).');

    const existente = db.prepare('SELECT * FROM connections WHERE channel_id = ?').get(canal.id);
    if (fluxo.conexaoId && existente && existente.id !== fluxo.conexaoId)
      throw new Error(`Você entrou com o canal "${canal.snippet?.title}", que já está conectado em outra conexão.`);
    if (fluxo.conexaoId && !existente && linha(fluxo.conexaoId))
      throw new Error(`Você entrou com o canal "${canal.snippet?.title}", mas estava reconectando outro. Escolha o mesmo canal.`);
    const id = existente?.id || 'c_' + crypto.randomBytes(5).toString('hex');
    const anterior = id && (await cofre.ler('conexao:' + id));
    const refresh = tok.refresh_token || anterior?.refreshToken;
    if (!refresh) throw new Error('O Google não devolveu o token de acesso contínuo. Remova o Rowaize Editor em myaccount.google.com/permissions e conecte de novo.');
    await cofre.gravar('conexao:' + id, { refreshToken: refresh });
    acessos.set(id, { token: tok.access_token, expira: Date.now() + (Number(tok.expires_in) || 3600) * 1000 });
    const avatar = canal.snippet?.thumbnails?.default?.url || null;
    if (existente) db.prepare('UPDATE connections SET title = ?, avatar_url = ?, scopes = ?, status = ? WHERE id = ?').run(canal.snippet?.title || '', avatar, escoposDados, 'ok', id);
    else db.prepare('INSERT INTO connections(id, channel_id, title, avatar_url, scopes, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
      .run(id, canal.id, canal.snippet?.title || '', avatar, escoposDados, 'ok', agoraISO());
    log(`YouTube: canal conectado (${id})`);
    return publico(linha(id));
  }

  /** access token válido da conexão (renova sozinho). permissao = 'upload' | 'edicao' | ... */
  async function tokenDe(conexaoId, permissao = null) {
    const c = linha(conexaoId);
    if (!c) throw new ErroGoogle('naoEncontrada', 'Conexão não encontrada.');
    if (c.status === 'reconectar') throw new ErroGoogle('invalid_grant', `O acesso ao canal "${c.title}" expirou. Clique em "Reconectar".`);
    if (permissao && !String(c.scopes).split(' ').includes(ESCOPOS[permissao]))
      throw new ErroGoogle('insufficientPermissions', `Falta a permissão "${permissao}" no canal "${c.title}". Clique em "Dar permissão".`, 403, { permissao, conexaoId });
    const a = acessos.get(conexaoId);
    if (a && a.expira - Date.now() > 60_000) return a.token;
    if (!renovando.has(conexaoId)) renovando.set(conexaoId, (async () => {
      try {
        const cred = await lerCred();
        const seg = await cofre.ler('conexao:' + conexaoId);
        if (!seg?.refreshToken || !cred.clientId) throw Object.assign(new Error('sem token'), { codigo: 'invalid_grant' });
        const tok = await oauth.renovar({ clientId: cred.clientId, clientSecret: cred.clientSecret, refreshToken: seg.refreshToken });
        acessos.set(conexaoId, { token: tok.access_token, expira: Date.now() + (Number(tok.expires_in) || 3600) * 1000 });
        if (tok.scope) db.prepare('UPDATE connections SET scopes = ? WHERE id = ?').run(tok.scope, conexaoId);
        return tok.access_token;
      } catch (e) {
        if (e.codigo === 'invalid_grant' || e.codigo === 'invalid_client' || e.codigo === 'unauthorized_client') {
          db.prepare('UPDATE connections SET status = ? WHERE id = ?').run('reconectar', conexaoId);
          acessos.delete(conexaoId);
          throw new ErroGoogle('invalid_grant', `O acesso ao canal "${c.title}" expirou ou foi revogado. Clique em "Reconectar".`);
        }
        throw e;
      } finally { renovando.delete(conexaoId); }
    })());
    return renovando.get(conexaoId);
  }

  /** chamada autenticada; se o Google disser que o token não vale (401), renova uma vez e repete */
  async function chamarComo(conexaoId, metodo, params, opcoes = {}) {
    const token = await tokenDe(conexaoId, opcoes.permissao);
    try { return await google.chamar(metodo, params, { ...opcoes, token, conexaoId }); }
    catch (e) {
      if (e.status !== 401) throw e;
      acessos.delete(conexaoId);
      return google.chamar(metodo, params, { ...opcoes, token: await tokenDe(conexaoId), conexaoId });
    }
  }
  async function chamarComChave(metodo, params, opcoes = {}) {
    const c = await lerCred();
    if (!c.apiKey) throw new ErroGoogle('semChave', 'Cadastre a API key em YouTube → Conexões (passo 3).');
    return google.chamar(metodo, params, { ...opcoes, apiKey: c.apiKey });
  }

  async function removerConexao(conexaoId) {
    const c = linha(conexaoId);
    if (!c) return false;
    const seg = await cofre.ler('conexao:' + conexaoId);
    if (seg?.refreshToken) await oauth.revogar(seg.refreshToken); // tira o acesso no Google também
    await cofre.apagar('conexao:' + conexaoId);
    acessos.delete(conexaoId);
    db.prepare('DELETE FROM connections WHERE id = ?').run(conexaoId);
    db.prepare('DELETE FROM analytics_daily WHERE connection_id = ?').run(conexaoId);
    log(`YouTube: conexão removida (${conexaoId})`);
    return true;
  }

  /** botão "Testar credenciais": videoCategories.list com a API key + channels.list?mine=true em cada canal */
  async function testar() {
    const res = { apiKey: null, conexoes: [] };
    try { const r = await chamarComChave('videoCategories.list', { part: 'snippet', regionCode: 'BR', hl: 'pt_BR' }); res.apiKey = { ok: true, detalhe: `${r.items?.length || 0} categorias lidas` }; }
    catch (e) { res.apiKey = { ok: false, erro: e.message }; }
    for (const c of listarConexoes()) {
      try {
        const r = await chamarComo(c.id, 'channels.list', { part: 'snippet,statistics', mine: 'true' });
        const canal = r.items?.[0];
        if (canal) db.prepare('UPDATE connections SET title = ?, avatar_url = ?, status = ? WHERE id = ?').run(canal.snippet?.title || c.titulo, canal.snippet?.thumbnails?.default?.url || c.avatar, 'ok', c.id);
        res.conexoes.push({ id: c.id, titulo: canal?.snippet?.title || c.titulo, ok: !!canal, inscritos: canal?.statistics?.hiddenSubscriberCount ? null : Number(canal?.statistics?.subscriberCount || 0) });
      } catch (e) { res.conexoes.push({ id: c.id, titulo: c.titulo, ok: false, erro: e.message }); }
    }
    return res;
  }

  /** o Google disse 401 numa chamada feita fora do chamarComo (ex.: upload): joga fora o access token para renovar */
  const invalidarToken = (conexaoId) => acessos.delete(conexaoId);

  return { invalidarToken, credenciais, salvarCredenciais, apagarCredenciais, listarConexoes, iniciarLogin, concluirLogin, tokenDe, chamarComo, chamarComChave, removerConexao, testar };
}
