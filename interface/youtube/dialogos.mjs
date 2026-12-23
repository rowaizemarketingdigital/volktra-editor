// Módulo YouTube — janelas nativas do Windows para escolher arquivos/pasta (o navegador não entrega o caminho
// do arquivo; o servidor local abre a janela "Abrir" do Windows e recebe os caminhos de verdade, sem copiar nada).
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export const EXT_VIDEO = ['.mp4', '.mov', '.mkv', '.webm', '.avi', '.m4v', '.wmv', '.flv', '.3gp', '.mpg', '.mpeg'];
export const EXT_THUMB = ['.jpg', '.jpeg', '.png', '.webp', '.bmp'];

let aberta = false;
function powershell(script) {
  if (process.platform !== 'win32') return Promise.reject(new Error('A janela de escolher arquivos só funciona no Windows. Arraste os arquivos para a tela.'));
  if (aberta) return Promise.reject(new Error('Já tem uma janela de escolher arquivo aberta (ela pode estar atrás da janela do Rowaize Editor).'));
  aberta = true;
  return new Promise((ok, falha) => {
    execFile('powershell.exe', ['-STA', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command',
      '[Console]::OutputEncoding = [Text.Encoding]::UTF8\n' + script], { windowsHide: true, maxBuffer: 4 * 1024 * 1024, timeout: 30 * 60_000 },
    (erro, stdout) => {
      aberta = false;
      if (erro) return falha(new Error('Não consegui abrir a janela do Windows.'));
      const linhas = String(stdout).split(/\r?\n/).map((l) => l.trim()).filter(Boolean);
      ok(linhas);
    });
  });
}
// janela dona "sempre na frente" (senão a janela de arquivo abre escondida atrás do navegador)
const DONA = "$dona = New-Object System.Windows.Forms.Form -Property @{TopMost=$true; ShowInTaskbar=$false; WindowState='Minimized'}\n$dona.Show(); $dona.Hide()";

/** janela "Abrir" com vários arquivos. tipo = 'video' | 'thumb' */
export async function escolherArquivos({ tipo = 'video', varios = true } = {}) {
  const exts = tipo === 'thumb' ? EXT_THUMB : EXT_VIDEO;
  const filtro = (tipo === 'thumb' ? 'Imagens' : 'Vídeos') + '|' + exts.map((e) => '*' + e).join(';') + '|Todos os arquivos|*.*';
  const linhas = await powershell(`Add-Type -AssemblyName System.Windows.Forms
${DONA}
$d = New-Object System.Windows.Forms.OpenFileDialog
$d.Title = '${tipo === 'thumb' ? 'Escolha a thumbnail' : 'Escolha os vídeos para enviar ao YouTube'}'
$d.Filter = '${filtro}'
$d.Multiselect = $${varios ? 'true' : 'false'}
if ($d.ShowDialog($dona) -eq 'OK') { $d.FileNames | ForEach-Object { $_ } }`);
  return linhas.filter((f) => exts.includes(path.extname(f).toLowerCase()) && fs.existsSync(f));
}
/** janela "Escolher pasta" → vídeos de dentro dela (sem subpastas) */
export async function escolherPasta() {
  const [pasta] = await powershell(`Add-Type -AssemblyName System.Windows.Forms
${DONA}
$d = New-Object System.Windows.Forms.FolderBrowserDialog
$d.Description = 'Escolha a pasta com os vídeos'
if ($d.ShowDialog($dona) -eq 'OK') { $d.SelectedPath }`);
  if (!pasta) return [];
  return fs.readdirSync(pasta).filter((f) => EXT_VIDEO.includes(path.extname(f).toLowerCase())).sort((a, b) => a.localeCompare(b, 'pt-BR', { numeric: true })).map((f) => path.join(pasta, f));
}
/** abre o Explorer com o arquivo selecionado */
export function mostrarNoExplorer(arquivo) {
  if (process.platform === 'win32') execFile('explorer.exe', ['/select,', arquivo], { windowsHide: false });
}
