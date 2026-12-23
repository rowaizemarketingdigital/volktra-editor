// Rowaize Editor — avisos do programa no lugar das caixas do navegador (alert/confirm/prompt). Carregado antes de todas as telas.
//   await avisar('texto')                     só avisa
//   await confirmar('Pergunta?\n\ndetalhes')  true/false · opções: { ok: 'Apagar', cancelar: 'Cancelar', perigo: true }
//   await perguntar('texto', valor)           texto digitado, ou null se cancelou
// A 1ª linha vira o título. O botão principal leva o verbo da pergunta ("Apagar a cena…?" → Apagar) e fica vermelho quando apaga algo.
// Regra: NUNCA usar alert/confirm/prompt nas telas; a função que chama precisa ser async (o "await" esquecido = sempre verdadeiro).
const AVISOS = (() => {
  const VERBOS = ['Apagar', 'Excluir', 'Tirar', 'Remover', 'Descartar', 'Parar', 'Sair', 'Trocar', 'Instalar', 'Consertar', 'Atualizar', 'Voltar', 'Salvar', 'Enviar', 'Gerar', 'Aplicar', 'Clonar', 'Fechar', 'Começar'];
  const PERIGO = ['Apagar', 'Excluir', 'Tirar', 'Remover', 'Descartar'];
  let fila = Promise.resolve();
  function abrir(tipo, texto, valor, op = {}) {
    // dois avisos ao mesmo tempo: o segundo espera o primeiro fechar
    const r = fila.then(() => new Promise((ok) => {
      const antes = document.activeElement;
      const [titulo, ...resto] = String(texto ?? '').split('\n'), verbo = titulo.trim().split(/[\s,.:!?]/)[0];
      const d = document.createElement('dialog'); d.className = 'aviso-app';
      const h = document.createElement('h3'); h.textContent = titulo; d.append(h);
      const corpo = resto.join('\n').trim();
      if (corpo) { const p = document.createElement('p'); p.textContent = corpo; d.append(p); }
      let campo = null;
      if (tipo === 'perguntar') { campo = document.createElement('input'); campo.className = 'campo'; campo.value = valor ?? ''; campo.maxLength = 300; d.append(campo); }
      const acoes = document.createElement('div'); acoes.className = 'acoes'; d.append(acoes);
      const botao = (txt, cls, res) => { const b = document.createElement('button'); b.type = 'button'; b.className = 'botao ' + cls; b.textContent = txt; b.onclick = () => fechar(res()); acoes.append(b); return b; };
      const nao = tipo === 'perguntar' ? null : false;
      const cancelando = verbo === 'Cancelar'; // "Cancelar a edição?": botões que não se confundem
      if (tipo !== 'avisar') botao(op.cancelar || (cancelando ? 'Não, continuar' : 'Cancelar'), 'fantasma', () => nao);
      const perigo = op.perigo ?? PERIGO.includes(verbo);
      const sim = botao(op.ok || (tipo === 'avisar' ? 'Entendi' : tipo === 'perguntar' ? 'Salvar' : cancelando ? 'Sim, cancelar' : VERBOS.includes(verbo) ? verbo : 'Continuar'), perigo ? 'perigo' : '', () => (tipo === 'perguntar' ? campo.value : true));
      function fechar(res) { window.removeEventListener('keydown', teclas, true); d.close(); d.remove(); try { antes?.focus?.({ preventScroll: true }); } catch {} ok(res); }
      // as teclas ficam só no aviso: o Esc não fecha também a janela que está por baixo
      function teclas(e) {
        e.stopImmediatePropagation();
        if (e.key === 'Escape') { e.preventDefault(); fechar(tipo === 'avisar' ? undefined : nao); }
        else if (e.key === 'Enter' && document.activeElement === campo) { e.preventDefault(); sim.click(); }
      }
      window.addEventListener('keydown', teclas, true);
      d.addEventListener('cancel', (e) => e.preventDefault());
      document.body.append(d); d.showModal();
      if (campo) { campo.focus(); campo.select(); } else (perigo ? acoes.firstElementChild : sim).focus();
    }));
    fila = r.catch(() => {});
    return r;
  }
  return {
    avisar: (t) => abrir('avisar', t), confirmar: (t, op) => abrir('confirmar', t, null, op), perguntar: (t, v, op) => abrir('perguntar', t, v, op),
  };
})();
const { avisar, confirmar, perguntar } = AVISOS;
