// Rowaize Editor — AVISO DO WINDOWS quando uma tarefa demorada termina (vídeo pronto ou parou com erro).
// Sai como notificação do próprio Windows, com o nome e o ícone do programa, mesmo com a janela minimizada ou fechada.
// Não aparece se o usuário está com a janela do programa na frente (a tela já mostra) nem se ele desligou a opção
// (janela "Acompanhar" → "Avisar no Windows"; guardada em %APPDATA%\VolktraEditor\avisos.json). VOLKTRA_SEM_AVISOS=1 desliga (testes).
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { PASTA_APP } from './janela.mjs';

const ARQ = path.join(PASTA_APP, 'avisos.json'), ICONE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'icone.png');
let naFrente = 0; // última vez que a janela do programa disse estar na frente
export const marcarFoco = (sim) => { naFrente = sim ? Date.now() : 0; };
export function avisosLigados() { try { return JSON.parse(fs.readFileSync(ARQ, 'utf8')).ligado !== false; } catch { return true; } }
export function ligarAvisos(sim) { fs.mkdirSync(PASTA_APP, { recursive: true }); fs.writeFileSync(ARQ, JSON.stringify({ ligado: !!sim })); }

// os textos vão por variável de ambiente e entram no aviso como TEXTO (título de vídeo com aspas, & ou < não quebra nada)
const PS = `$ErrorActionPreference='Stop'
$k='HKCU:\\Software\\Classes\\AppUserModelId\\VolktraEditor'
if (-not (Test-Path $k)) { New-Item -Path $k -Force | Out-Null }
Set-ItemProperty -Path $k -Name DisplayName -Value 'Rowaize Editor'
if ($env:VE_ICONE) { Set-ItemProperty -Path $k -Name IconUri -Value $env:VE_ICONE }
[Windows.UI.Notifications.ToastNotificationManager, Windows.UI.Notifications, ContentType=WindowsRuntime] | Out-Null
$x=[Windows.UI.Notifications.ToastNotificationManager]::GetTemplateContent([Windows.UI.Notifications.ToastTemplateType]::ToastText02)
$t=$x.GetElementsByTagName('text')
$t.Item(0).AppendChild($x.CreateTextNode($env:VE_TITULO)) | Out-Null
$t.Item(1).AppendChild($x.CreateTextNode($env:VE_TEXTO)) | Out-Null
[Windows.UI.Notifications.ToastNotificationManager]::CreateToastNotifier('VolktraEditor').Show([Windows.UI.Notifications.ToastNotification]::new($x))`;

export function avisarWindows(titulo, texto) {
  if (process.platform !== 'win32' || process.env.VOLKTRA_SEM_AVISOS === '1' || Date.now() - naFrente < 9000 || !avisosLigados()) return false;
  try {
    const p = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS], {
      windowsHide: true, stdio: 'ignore', env: { ...process.env, VE_TITULO: String(titulo).slice(0, 120), VE_TEXTO: String(texto).slice(0, 220), VE_ICONE: fs.existsSync(ICONE) ? ICONE : '' } });
    p.on('error', () => {}); p.unref();
    return true;
  } catch { return false; }
}
/** nome bonito do projeto (título do pedido) */
export function tituloDo(pasta) { try { return JSON.parse(fs.readFileSync(path.join(pasta, 'pedido.json'), 'utf8')).titulo || path.basename(pasta); } catch { return path.basename(pasta); } }
