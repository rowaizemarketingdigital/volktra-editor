// =====================================================================================
// Rowaize Editor — MINHA MARCA no servidor (motor\marca.mjs guarda e aplica)
//   GET    /api/marcas                         lista (a padrão primeiro)
//   POST   /api/marcas                         { nome, padrao, cores, fontes, legenda, logoPos, logoTam, logoOpac, marcaDagua,
//                                                vinhetasNosCortes, chamadaFinal, perfil, hashtags }  cria/atualiza
//   DELETE /api/marcas/<id>
//   PUT    /api/marcas/<id>/arquivo?papel=logo|intro|outro&nome=x.png   (corpo = o arquivo)
//   DELETE /api/marcas/<id>/arquivo?papel=...
//   GET    /api/marcas/<id>/arquivo/<papel>    (prévia na tela)
// noPedido(pedido, marcaId): grava pedido.marca e usa a marca como PADRÃO do que o usuário deixou vazio/padrão
// (chamada final, @, hashtags, legenda com a fonte/tema padrão).
// =====================================================================================
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { listarMarcas, lerMarca, salvarMarca, salvarArquivo, apagarMarca } from '../motor/marca.mjs';
import { receberArquivo } from './envio.mjs';

const EXT = { logo: ['.png', '.jpg', '.jpeg', '.webp'], intro: ['.mp4', '.mov', '.m4v', '.webm'], outro: ['.mp4', '.mov', '.m4v', '.webm'] };
const TIPO = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.m4v': 'video/mp4', '.webm': 'video/webm' };

/** o que vai para a tela (sem caminho de disco) */
const publica = (m) => m && ({ ...m, logo: !!m.logo, intro: !!m.intro, outro: !!m.outro, arquivos: undefined });

export function noPedido(pedido, marcaId, { FONTE_PADRAO }) {
  const m = marcaId === '' ? null : lerMarca(marcaId);
  if (!m) { delete pedido.marca; return pedido; }
  pedido.marca = m.id;
  if (!String(pedido.chamadaFinal || '').trim() && m.chamadaFinal) pedido.chamadaFinal = m.chamadaFinal;
  if (!String(pedido.perfil || '').trim() && m.perfil) pedido.perfil = m.perfil;
  if (m.hashtags.length) pedido.hashtags = m.hashtags;
  // legenda: a da marca vale se o usuário deixou a padrão (Arial Black, tema clássico, sem cores mudadas)
  const l = pedido.legenda;
  if (m.legenda && l && (!l.fonte || l.fonte === FONTE_PADRAO) && (!l.tema || l.tema === 'classico') && !l.cor && !l.destaque && !l.contorno && !l.estilo) {
    const { fonte, tema, cor, destaque, contorno } = m.legenda;
    Object.assign(l, Object.fromEntries(Object.entries({ fonte, tema, cor, destaque, contorno }).filter(([, v]) => v)));
  }
  return pedido;
}

export async function rotasMarcas(req, res, rota, url, { json, lerCorpo }) {
  if (!rota.startsWith('/api/marcas')) return false;
  try {
    if (rota === '/api/marcas' && req.method === 'GET') return json(res, 200, listarMarcas().map(publica)), true;
    if (rota === '/api/marcas' && req.method === 'POST') return json(res, 200, publica(salvarMarca(JSON.parse((await lerCorpo(req)) || '{}')))), true;
    const m = rota.match(/^\/api\/marcas\/([a-z0-9-]+)(?:\/arquivo(?:\/(logo|intro|outro))?)?$/);
    if (!m) return false;
    const [, id, papelUrl] = m, temArquivo = rota.includes('/arquivo');
    if (!lerMarca(id)) return json(res, 404, { erro: 'Marca não encontrada.' }), true;
    if (!temArquivo && req.method === 'DELETE') return json(res, 200, { ok: apagarMarca(id) }), true;
    if (temArquivo && papelUrl && req.method === 'GET') {
      const f = lerMarca(id)[papelUrl];
      if (!f) { res.writeHead(404); res.end(); return true; }
      res.writeHead(200, { 'Content-Type': TIPO[path.extname(f).toLowerCase()] || 'application/octet-stream', 'Cache-Control': 'no-store' });
      { const st = fs.createReadStream(f); st.pipe(res); res.on('close', () => st.destroy()); } return true; // fecha o arquivo se a tela desistir (senão o Windows não deixa trocar a logo)
    }
    const papel = url.searchParams.get('papel');
    if (temArquivo && !papelUrl && req.method === 'DELETE') return json(res, 200, publica(salvarArquivo(id, papel, null))), true;
    if (temArquivo && !papelUrl && req.method === 'PUT') {
      const ext = path.extname(String(url.searchParams.get('nome') || '')).toLowerCase();
      if (!EXT[papel]?.includes(ext)) return json(res, 400, { erro: papel === 'logo' ? 'A logo precisa ser PNG (de preferência com fundo transparente), JPG ou WEBP.' : 'A vinheta precisa ser um vídeo MP4, MOV ou WEBM.' }), true;
      const tmp = path.join(os.tmpdir(), `volktra-marca-${Date.now()}${ext}`);
      await receberArquivo(req, tmp);
      return json(res, 200, publica(salvarArquivo(id, papel, tmp, ext))), true;
    }
  } catch (e) { json(res, 400, { erro: e.message }); return true; }
  return false;
}
