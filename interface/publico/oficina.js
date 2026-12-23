// Rowaize Editor — andamento de atualizar / voltar / consertar, com o programa fechado (quem responde é o motor\oficina.mjs).
// Usado pela janela que já estava aberta (index.html) e pela página simples da própria oficina.
const OFICINA = (() => {
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const SINAL = { feita: '✓', agora: '', pulada: '–', espera: '' };
  let ligado = false;
  function desenhar(e) {
    const c = document.getElementById('of-cobertura'); if (!c) return;
    c.classList.remove('escondido');
    c.innerHTML = `<div class="of-caixa"><h2>${esc(e.titulo)}…</h2>`
      + `<ol class="of-etapas">${(e.etapas || []).map((x) => `<li class="${esc(x.estado)}"><i>${SINAL[x.estado] ?? ''}</i><span>${esc(x.nome)}${x.estado === 'pulada' ? ' <small>(não precisou)</small>' : ''}</span></li>`).join('')}</ol>`
      + (e.erro ? `<p class="of-erro">⚠ ${esc(e.erro)}</p>` : `<p class="of-linha">${esc(e.linha || '')}</p>`)
      + `<p class="of-dica">${esc(e.dica || 'Pode deixar esta janela aberta: o programa volta sozinho. Seus vídeos e projetos não são mexidos.')}</p></div>`;
  }
  /** desde = "desde" do servidor antes de fechar (GET /api/oficina): quando mudar, o programa já é o novo */
  function acompanhar(desde = null, titulo = 'Preparando') {
    if (ligado) return; ligado = true;
    window.VOLKTRA_OFICINA = true; // o aviso "o programa foi fechado" (tema.js) não aparece
    let ultimo = { titulo, etapas: [] }, sumiu = Date.now();
    desenhar(ultimo);
    const olhar = async () => {
      try {
        const r = await fetch('/api/oficina', { cache: 'no-store' });
        if (r.status === 404) return location.replace('/' + location.search); // voltou para uma versão que não tem esta rota
        const e = await r.json();
        sumiu = Date.now();
        if (e.oficina) { ultimo = e; desenhar(e); }
        else if (e.aberto && e.desde !== desde) return location.replace('/' + location.search);
      } catch {
        if (Date.now() - sumiu > 90_000) desenhar({ ...ultimo, linha: '', dica: 'Está demorando mais que o normal. Feche esta janela e abra pelo atalho "Rowaize Editor". Se não abrir, rode o "Instalar VolktraEditor.bat".' });
      }
      setTimeout(olhar, 800);
    };
    setTimeout(olhar, 800);
  }
  return { acompanhar };
})();
