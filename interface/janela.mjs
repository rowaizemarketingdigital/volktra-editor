// Rowaize Editor — abrir como PROGRAMA (janela própria), e não como aba do navegador.
// Usa o "modo aplicativo" do Edge (ou Chrome): janela sem abas e sem barra de endereço, com perfil próprio em
// %APPDATA%\VolktraEditor\janela (não mistura com o navegador do usuário; lembra tamanho e posição da janela).
// Também: vigia se a janela foi fechada (a página manda um "estou aqui" a cada 4 s) para o programa fechar junto,
// e cria o ícone + o atalho na Área de Trabalho.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync, execFile } from 'node:child_process';

export const PASTA_APP = path.join(process.env.APPDATA || path.join(os.homedir(), '.config'), 'VolktraEditor');

/** Edge (vem com o Windows) ou Chrome — pelos lugares padrão de instalação (variáveis do Windows, sem caminho fixo) */
export function acharNavegador() {
  const bases = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean);
  const candidatos = [];
  for (const b of bases) candidatos.push(path.join(b, 'Microsoft', 'Edge', 'Application', 'msedge.exe'));
  for (const b of bases) candidatos.push(path.join(b, 'Google', 'Chrome', 'Application', 'chrome.exe'));
  return candidatos.find((c) => fs.existsSync(c)) || null;
}

/** abre a interface numa janela de programa. Sem Edge/Chrome: abre no navegador padrão (como antes) */
export function abrirJanela(url, { log = () => {} } = {}) {
  const exe = acharNavegador();
  if (!exe) { abrirNoNavegadorPadrao(url); log('Edge/Chrome não encontrado: abri no navegador padrão.'); return false; }
  const perfil = path.join(PASTA_APP, 'janela');
  const primeira = !fs.existsSync(perfil);
  fs.mkdirSync(perfil, { recursive: true });
  // não deixar o Edge desse perfil rodando escondido depois de fechar a janela (senão "fechar" não fecha o programa)
  const estado = path.join(perfil, 'Local State');
  try {
    const j = fs.existsSync(estado) ? JSON.parse(fs.readFileSync(estado, 'utf8')) : {};
    if (j.background_mode?.enabled !== false) { j.background_mode = { enabled: false }; fs.writeFileSync(estado, JSON.stringify(j)); }
  } catch {}
  const args = [`--app=${url}`, `--user-data-dir=${perfil}`, '--no-first-run', '--no-default-browser-check', '--disable-features=Translate,msEdgeStartupBoost',
    // janela minimizada/atrás de outra: sem isso o Edge segura o sinal da página (1 por minuto) e o programa fechava sozinho
    '--disable-background-timer-throttling', '--disable-renderer-backgrounding', '--disable-backgrounding-occluded-windows'];
  if (primeira) args.push('--window-size=1500,930');
  const p = spawn(exe, args, { detached: true, stdio: 'ignore', windowsHide: false });
  p.on('error', () => abrirNoNavegadorPadrao(url));
  p.unref();
  return true;
}
export function abrirNoNavegadorPadrao(url) {
  if (process.platform === 'win32') execFile('rundll32', ['url.dll,FileProtocolHandler', url], { windowsHide: true });
  else execFile(process.platform === 'darwin' ? 'open' : 'xdg-open', [url]);
}

/**
 * Vigia da janela: o programa fecha quando nenhuma janela manda sinal por `tolerancia` ms e não há trabalho rodando
 * (edição do Claude, upload, voz...). ocupado() → texto do que está rodando, ou null.
 */
export function criarVigia({ ocupado = () => null, aoFechar, log = () => {}, tolerancia = 90_000, espera = 90_000 }) {
  const inicio = Date.now();
  let ultimo = 0, avisado = null;
  const timer = setInterval(() => {
    const semSinal = ultimo ? Date.now() - ultimo : Date.now() - inicio;
    if (semSinal < (ultimo ? tolerancia : espera)) { avisado = null; return; }
    const trabalho = ocupado();
    if (trabalho) { if (avisado !== trabalho) { log(`Janela fechada, mas ainda ${trabalho}: termino em segundo plano antes de fechar.`); avisado = trabalho; } return; }
    clearInterval(timer);
    log('Janela fechada: encerrando o Rowaize Editor.');
    aoFechar();
  }, 3000);
  timer.unref?.();
  return {
    sinal() { ultimo = Date.now(); },
    // a página está saindo (fechou ou recarregou): se não voltar a mandar sinal em ~5 s, fecha
    saiu() { ultimo = Date.now() - tolerancia + 8000; },
  };
}

/** ícone (R azul em fundo preto) em interface\icone.ico/.png — gerado com o ffmpeg e a fonte da biblioteca */
export function garantirIcone({ RAIZ, ffmpeg }) {
  const ico = path.join(RAIZ, 'interface', 'icone.ico'), png = path.join(RAIZ, 'interface', 'icone.png');
  if (fs.existsSync(ico) && fs.existsSync(png)) return { ico, png };
  const fonte = ['exo-2-900.ttf', 'russo-one-400.ttf', 'ariblk.ttf'].map((f) => path.join(RAIZ, 'fontes', f)).find((f) => fs.existsSync(f));
  if (!fonte) return null;
  const f = fonte.replace(/\\/g, '/').replace(/:/g, '\\:');
  const filtro = `color=c=0x050605:s=256x256,format=rgba,drawbox=x=10:y=10:w=236:h=236:color=0x9FBDE4@0.16:t=fill,`
    + `drawbox=x=10:y=10:w=236:h=236:color=0x9FBDE4@0.85:t=6,`
    + `drawtext=fontfile='${f}':text='R':fontsize=190:fontcolor=0x9FBDE4:x=(w-tw)/2:y=(h-th)/2+6:shadowcolor=0x9FBDE4@0.5:shadowx=0:shadowy=0`;
  const r1 = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'lavfi', '-i', filtro, '-frames:v', '1', png], { windowsHide: true });
  if (r1.status !== 0) return null;
  const r2 = spawnSync(ffmpeg, ['-hide_banner', '-loglevel', 'error', '-y', '-i', png, '-vf', 'scale=256:256', ico], { windowsHide: true });
  return r2.status === 0 ? { ico, png } : null;
}

/** atalho "Rowaize Editor" na Área de Trabalho (abre minimizado: a janela do console some em 1 s) */
export function criarAtalho({ RAIZ, ico }) {
  if (process.platform !== 'win32' || process.env.VOLKTRA_SEM_ATALHO === '1') return null; // VOLKTRA_SEM_ATALHO=1: testes numa cópia do programa
  const bat = path.join(RAIZ, 'Abrir VolktraEditor.bat');
  const ps = `$d=[Environment]::GetFolderPath('Desktop'); $l=Join-Path $d 'Rowaize Editor.lnk';
$s=(New-Object -ComObject WScript.Shell).CreateShortcut($l); $s.TargetPath=$env:VE_BAT; $s.WorkingDirectory=$env:VE_RAIZ;
$s.WindowStyle=7; $s.Description='Rowaize Editor'; if ($env:VE_ICO) { $s.IconLocation=$env:VE_ICO + ',0' }; $s.Save(); Write-Output $l`;
  const r = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', ps],
    { encoding: 'utf8', windowsHide: true, env: { ...process.env, VE_BAT: bat, VE_RAIZ: RAIZ, VE_ICO: ico || '' } });
  return r.status === 0 ? r.stdout.trim() : null;
}
