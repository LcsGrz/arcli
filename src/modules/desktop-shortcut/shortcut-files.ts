/**
 * Lo que abre el acceso directo: rutas absolutas, tomadas de la instalacion que lo creo. Sin `cliPath` (se creo desde
 * el codigo fuente), abre el `arcli` del PATH; sin `nodePath`, `cliPath` es el programa armado y se abre solo.
 */
export interface ShortcutTarget {
  readonly cliPath?: string;
  readonly nodePath?: string;
}

export const SHORTCUT_NAME = 'ARCLI';
export const MAC_BUNDLE_ID = 'com.github.lcsgrz.arcli';
export const LINUX_ENTRY_MARKER = 'X-ARCLI-Generated=true';

const FAILURE_MESSAGE =
  'ARCLI terminó con un error. Si no vuelve a abrir, recreá el acceso directo con `arcli acceso-directo`.';

// Recrear el acceso directo no lo arregla: pasa si nunca se instalo (se creo desde el codigo fuente) o si se cambio de
// version de Node (por ejemplo con nvm) y ARCLI quedo en la anterior.
const NOT_INSTALLED_MESSAGE =
  'No se encontró ARCLI instalado. Instalalo con `npm install -g arcli` y volvé a abrir el acceso directo.';

const PROGRAM_MOVED_MESSAGE =
  'No se encontró el programa de ARCLI. Si lo moviste, recreá el acceso directo con `arcli acceso-directo`.';

const notFoundMessage = ({ cliPath, nodePath }: ShortcutTarget): string =>
  cliPath && !nodePath ? PROGRAM_MOVED_MESSAGE : NOT_INSTALLED_MESSAGE;

function quotePosix(value: string): string {
  return `'${value.replaceAll("'", `'\\''`)}'`;
}

/**
 * Lanzador de macOS y Linux. Si Node o ARCLI cambiaron de lugar, prueba con el `arcli` del PATH, y si tampoco esta,
 * avisa que falta instalarlo. Al terminar con un error espera un Enter, porque si no la ventana se cierra sin que se
 * llegue a leer; 130 es salir con Ctrl+C.
 */
export function buildPosixLauncher(target: ShortcutTarget): string {
  const cli = quotePosix(target.cliPath ?? '');
  const node = quotePosix(target.nodePath ?? '');
  const [isThere, command] = target.nodePath
    ? [`[ -x ${node} ] && [ -f ${cli} ]`, `${node} ${cli}`]
    : [`[ -x ${cli} ]`, cli];
  const pathCheck =
    target.cliPath === undefined
      ? 'if'
      : `if ${isThere}; then
  ${command}
elif`;

  return `#!/bin/sh
# Generado por \`arcli acceso-directo\`.
printf '\\033]0;${SHORTCUT_NAME}\\007'
cd "$HOME" || exit 1
${pathCheck} command -v arcli >/dev/null 2>&1; then
  arcli
else
  printf '%s\\n' ${quotePosix(notFoundMessage(target))}
  printf 'Presioná Enter para cerrar.'
  read -r _
  exit 127
fi
status=$?
if [ "$status" -ne 0 ] && [ "$status" -ne 130 ]; then
  printf '\\n%s\\n' ${quotePosix(FAILURE_MESSAGE)}
  printf 'Presioná Enter para cerrar.'
  read -r _
fi
exit "$status"
`;
}

/** Lanzador de Windows, equivalente a `buildPosixLauncher`. En un `.cmd`, un `%` literal se escribe `%%`. */
export function buildWindowsLauncher(target: ShortcutTarget): string {
  const { cliPath, nodePath } = target;
  const escape = (value: string) => value.replaceAll('%', '%%');
  const [setNode, ifNode, runNode] = nodePath
    ? [[`set "ARCLI_NODE=${escape(nodePath)}"`], 'if exist "%ARCLI_NODE%" ', '"%ARCLI_NODE%" ']
    : [[], '', ''];

  return [
    '@echo off',
    'rem Generado por `arcli acceso-directo`.',
    'chcp 65001 >nul',
    `title ${SHORTCUT_NAME}`,
    'cd /d "%USERPROFILE%"',
    ...(cliPath === undefined
      ? ['where arcli >nul 2>&1 || goto sinarcli', 'call arcli']
      : [
          ...setNode,
          `set "ARCLI_CLI=${escape(cliPath)}"`,
          `${ifNode}if exist "%ARCLI_CLI%" goto directo`,
          'where arcli >nul 2>&1 || goto sinarcli',
          'call arcli',
          'goto fin',
          ':directo',
          `${runNode}"%ARCLI_CLI%"`,
          ':fin',
        ]),
    'if not errorlevel 1 exit /b 0',
    'echo.',
    `echo ${FAILURE_MESSAGE}`,
    'pause',
    'exit /b 1',
    ':sinarcli',
    `echo ${notFoundMessage(target)}`,
    'pause',
    'exit /b 1',
    '',
  ].join('\r\n');
}

function escapeXml(value: string): string {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

export function buildMacInfoPlist(executableName: string, iconFileName: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleExecutable</key>
  <string>${escapeXml(executableName)}</string>
  <key>CFBundleIconFile</key>
  <string>${escapeXml(iconFileName)}</string>
  <key>CFBundleIdentifier</key>
  <string>${MAC_BUNDLE_ID}</string>
  <key>CFBundleName</key>
  <string>${SHORTCUT_NAME}</string>
  <key>CFBundlePackageType</key>
  <string>APPL</string>
</dict>
</plist>
`;
}

/** El ejecutable de la `.app`: abre el lanzador en la Terminal, sin pedir permisos de automatizacion. */
export function buildMacExecutable(launcherFileName: string): string {
  return `#!/bin/sh
exec open -a Terminal "$(dirname "$0")/../Resources/${launcherFileName}"
`;
}

/** Un valor de `Exec=`: primero las reglas de `Exec` y despues las de cualquier cadena del `.desktop`. */
function quoteDesktopExec(value: string): string {
  const quoted = value.replace(/[\\"`$]/g, '\\$&').replaceAll('%', '%%');

  return `"${quoted}"`.replaceAll('\\', '\\\\');
}

export function buildLinuxDesktopEntry(launcherPath: string, iconPath: string): string {
  return `[Desktop Entry]
Type=Application
Name=${SHORTCUT_NAME}
Comment=Emití y revisá comprobantes de ARCA
Exec=${quoteDesktopExec(launcherPath)}
Icon=${iconPath}
Terminal=true
Categories=Office;Finance;
${LINUX_ENTRY_MARKER}
`;
}

function quotePowerShell(value: string): string {
  return `'${value.replaceAll("'", "''")}'`;
}

export interface WindowsShortcutOptions {
  readonly commandInterpreter: string;
  readonly iconPath: string;
  readonly launcherPath: string;
  readonly shortcutPath: string;
  readonly workingDirectory: string;
}

/** Script de PowerShell que crea el `.lnk`. Las comillas dobles de `/c` las saca cmd: sin ellas falla con espacios. */
export function buildWindowsShortcutScript(options: WindowsShortcutOptions): string {
  return [
    "$ErrorActionPreference = 'Stop'",
    `$link = (New-Object -ComObject WScript.Shell).CreateShortcut(${quotePowerShell(options.shortcutPath)})`,
    `$link.TargetPath = ${quotePowerShell(options.commandInterpreter)}`,
    `$link.Arguments = ${quotePowerShell(`/c ""${options.launcherPath}""`)}`,
    `$link.WorkingDirectory = ${quotePowerShell(options.workingDirectory)}`,
    `$link.IconLocation = ${quotePowerShell(`${options.iconPath},0`)}`,
    `$link.Description = '${SHORTCUT_NAME}'`,
    '$link.Save()',
  ].join('\n');
}

/** Pide el escritorio real: con OneDrive no siempre es `~/Desktop`. En UTF-8, por los nombres con tilde. */
export const WINDOWS_DESKTOP_SCRIPT = [
  '[Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
  "[Environment]::GetFolderPath('Desktop')",
].join('\n');

/** `-EncodedCommand` espera UTF-16 en base64: evita pelear con las comillas de cada shell. */
export function encodePowerShell(script: string): string {
  return Buffer.from(script, 'utf16le').toString('base64');
}
