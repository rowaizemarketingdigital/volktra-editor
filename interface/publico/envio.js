// Rowaize Editor — "Continuar envio" (Meus vídeos): o pedido foi criado, mas algum arquivo não chegou (programa fechado, disco cheio…).
// GET /api/projetos/<id>/envio diz o que falta; o usuário escolhe os arquivos de novo e só o que falta é enviado.
const EV = (() => {
  const m = $('#m-envio'), corpo = $('#ev-corpo'), btn = $('#ev-enviar'), erro = $('#ev-erro');
  const NOMES = { video: 'vídeo', narracao: 'narração', voz: 'voz de personagem', material: 'material', apresentador: 'pose do personagem', webcam: 'webcam' };
  let id = null, d = null, escolhidos = new Map(), enviando = false;
  const chaveDe = (a) => a.tipo + '/' + a.salvo;
  const fechar = () => { if (enviando) return; m.classList.add('escondido'); id = null; if (naLista()) carregarLista(); };
  function desenhar() {
    if (!d.conhecido) { // pedido feito antes de o programa guardar a lista de arquivos
      corpo.innerHTML = d.videos.length || ['animado', 'carrossel'].includes(d.formato)
        ? `<p style="margin:0">Este envio parou no meio e não dá para saber se faltou algum arquivo.${d.videos.length ? ` Chegou: <b>${d.videos.map(esc).join(', ')}</b>.` : ''}</p><p class="dica" style="margin:8px 0 0">Se é tudo o que você tinha anexado, pode usar assim. Senão, exclua este e envie de novo.</p>`
        : '<p style="margin:0">Nenhum vídeo deste pedido chegou. Exclua este cartão e envie o pedido de novo.</p>';
      btn.classList.toggle('escondido', !(d.videos.length || ['animado', 'carrossel'].includes(d.formato)));
      btn.querySelector('span').textContent = 'Usar o que chegou'; return travarBotao(btn, null);
    }
    const resta = d.faltam.filter((a) => !escolhidos.has(chaveDe(a)));
    btn.classList.remove('escondido'); btn.querySelector('span').textContent = d.faltam.length ? 'Enviar o que falta' : 'Terminar';
    corpo.innerHTML = d.faltam.length ? `
      <p style="margin:0">${d.total - d.faltam.length ? `${d.total - d.faltam.length} de ${d.total} arquivos já chegaram. ` : ''}Escolha de novo ${d.faltam.length === 1 ? 'o arquivo que falta' : 'os que faltam'}:</p>
      <ul class="ev-lista">${d.faltam.map((a) => `<li class="${escolhidos.has(chaveDe(a)) ? 'tem' : ''}" data-a="${esc(chaveDe(a))}"><i>${escolhidos.has(chaveDe(a)) ? '✓' : '•'}</i><span><b>${esc(a.nome)}</b><small>${NOMES[a.tipo]} · ${tamanho(a.tamanho)}</small></span><div class="barra escondido"><i></i></div></li>`).join('')}</ul>
      <button class="botao fantasma" id="ev-escolher" type="button">Escolher arquivos…</button>` : '<p style="margin:0">Todos os arquivos já chegaram. Falta só terminar.</p>';
    if ($('#ev-escolher')) $('#ev-escolher').onclick = () => $('#ev-arquivos').click();
    travarBotao(btn, resta.length ? `Falta escolher: ${resta.map((a) => a.nome).join(', ')}` : null);
  }
  $('#ev-arquivos').onchange = (e) => {
    const fora = [];
    for (const f of [...e.target.files]) {
      // o mesmo arquivo = mesmo nome e mesmo tamanho; dois iguais no pedido: um para cada
      const a = d.faltam.find((x) => !escolhidos.has(chaveDe(x)) && x.nome === f.name && x.tamanho === f.size);
      if (a) escolhidos.set(chaveDe(a), f); else fora.push(f.name);
    }
    e.target.value = ''; desenhar();
    erro.textContent = fora.length ? `Não ${fora.length === 1 ? 'é um arquivo' : 'são arquivos'} deste pedido (nome ou tamanho diferente): ${fora.join(', ')}` : '';
  };
  btn.onclick = async () => {
    enviando = true; btn.disabled = true; btn.querySelector('span').textContent = 'Enviando…'; erro.textContent = '';
    if ($('#ev-escolher')) $('#ev-escolher').disabled = true;
    try {
      for (const a of d.faltam) {
        const li = $$('.ev-lista li', corpo).find((x) => x.dataset.a === chaveDe(a));
        await enviarArquivo(id, { arquivo: escolhidos.get(chaveDe(a)), barra: li && $('.barra', li) }, a.tipo, a.salvo);
      }
      const r = await fetch(`/api/projetos/${id}/concluir`, { method: 'POST' });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).erro || 'Não consegui terminar o envio.');
      enviando = false; fechar();
    } catch (e) {
      enviando = false; const txt = e.message;
      await abrir(id); erro.textContent = txt;
    }
  };
  $('#ev-fechar').onclick = fechar;
  m.addEventListener('click', (e) => { if (e.target === m) fechar(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !m.classList.contains('escondido')) fechar(); });
  async function abrir(x) {
    id = x; escolhidos = new Map(); erro.textContent = ''; btn.disabled = true;
    $('#ev-titulo').textContent = PROJETOS.find((p) => p.id === x)?.titulo || x;
    corpo.innerHTML = '<p class="dica" style="margin:0">Conferindo o que já chegou…</p>'; m.classList.remove('escondido');
    try { const r = await fetch(`/api/projetos/${x}/envio`); d = await r.json(); if (!r.ok) throw new Error(d.erro); desenhar(); } catch (e) { corpo.innerHTML = ''; erro.textContent = e.message || 'Não consegui conferir o envio.'; }
  }
  return { abrir };
})();
