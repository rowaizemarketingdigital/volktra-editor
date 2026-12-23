// =====================================================================================
// Rowaize Editor — BANCO DE MÍDIA LIVRE na tela (motor\midia.mjs faz a busca e o download)
//   GET    /api/midia/bancos              bancos, se estão ligados (chave cadastrada) e como pegar a chave
//   POST   /api/midia/chave               { banco, chave } → testa no banco e guarda no cofre do Windows
//   DELETE /api/midia/chave/<banco>       apaga a chave (rota própria)
//   POST   /api/midia/buscar              { texto, tipo: foto|video, orientacao, bancos } → { itens, avisos }
//   POST   /api/midia/baixar              { projeto, banco, id } → baixa para projetos\video-<projeto>\materiais\ (+ creditos.txt)
// O servidor só baixa o que ELE MESMO achou numa busca (a tela manda banco + id, nunca um endereço).
// =====================================================================================
import fs from 'node:fs';
import { BANCOS, buscar, baixar, lerChaves, gravarChave, apagarChave, testarChave } from '../motor/midia.mjs';

export function criarMidia({ pastaDoProjeto, log = () => {} }) {
  const achados = new Map(); // "banco:id" → item (das últimas buscas)
  const lembrar = (itens) => { for (const it of itens) achados.set(`${it.banco}:${it.id}`, it); while (achados.size > 3000) achados.delete(achados.keys().next().value); };

  async function rotas(req, res, rota, { json, lerCorpo }) {
    if (!rota.startsWith('/api/midia/')) return false;
    const corpo = async () => JSON.parse((await lerCorpo(req, 100_000)) || '{}');
    try {
      if (rota === '/api/midia/bancos' && req.method === 'GET') {
        const ch = await lerChaves().catch(() => ({}));
        json(res, 200, Object.entries(BANCOS).map(([id, b]) => ({ id, nome: b.nome, precisaChave: b.chave, ligado: !b.chave || !!ch[id], tipos: b.tipos, site: b.site, comoPegar: b.comoPegar || '', licenca: b.licenca,
          chaveFim: ch[id] ? '…' + String(ch[id]).slice(-4) : null })));
        return true;
      }
      if (rota === '/api/midia/chave' && req.method === 'POST') {
        const d = await corpo();
        if (!BANCOS[d.banco]?.chave) return json(res, 400, { erro: 'Esse banco não usa chave.' }), true;
        const chave = String(d.chave || '').trim();
        if (chave.length < 8) return json(res, 400, { erro: 'Cole a chave inteira.' }), true;
        const t = await testarChave(d.banco, chave);
        if (!t.ok) return json(res, 400, { erro: t.erro }), true;
        await gravarChave(d.banco, chave); log(`Banco de mídia: chave do ${BANCOS[d.banco].nome} cadastrada`);
        json(res, 200, { ok: true }); return true;
      }
      const m = rota.match(/^\/api\/midia\/chave\/([a-z]+)$/);
      if (m && req.method === 'DELETE') { await apagarChave(m[1]); json(res, 200, { ok: true }); return true; }
      if (rota === '/api/midia/buscar' && req.method === 'POST') {
        const d = await corpo();
        const r = await buscar({ texto: d.texto, tipo: d.tipo === 'video' ? 'video' : 'foto', orientacao: ['vertical', 'horizontal'].includes(d.orientacao) ? d.orientacao : 'qualquer',
          bancos: Array.isArray(d.bancos) && d.bancos.length ? d.bancos : null, qtd: Math.max(6, Math.min(30, +d.qtd || 15)) });
        lembrar(r.itens);
        json(res, 200, { ...r, itens: r.itens.map(({ url, ...resto }) => resto) }); return true; // o endereço do arquivo fica só no servidor
      }
      if (rota === '/api/midia/baixar' && req.method === 'POST') {
        const d = await corpo();
        const it = achados.get(`${d.banco}:${d.id}`);
        if (!it) return json(res, 400, { erro: 'Busque de novo e escolha outra vez (o resultado expirou).' }), true;
        const P = pastaDoProjeto(String(d.projeto || ''));
        if (!P || !fs.existsSync(P)) return json(res, 404, { erro: 'Esse vídeo não existe mais.' }), true;
        const r = await baixar(it, P); log(`Banco de mídia: ${r.arquivo} → ${d.projeto}`);
        json(res, 200, r); return true;
      }
    } catch (e) { json(res, 400, { erro: e.message }); return true; }
    return false;
  }
  return { rotas };
}
