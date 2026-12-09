import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { errorPanel } from '../../components/errorPanel';
import { noticePanel } from '../../components/noticePanel';
import { dataPanel, listingPanel, sheetPanel, tipPanel } from '../../components/rolePanels';
import { formatTerminalOutput } from '../../stream/terminal-stream';
import { UI_THEME } from '../../theme/theme';
import { renderJson } from '../renderJson';
import { panelContentWidth, renderPanel } from '../renderPanel';
import {
  bold,
  codeSpans,
  colorize,
  literal,
  renderForTarget,
  stripAnsi,
  toneText,
  visibleWidth,
  wrapBalancedText,
  wrapPlainText,
} from '../text';

/**
 * Los comandos entre backticks de un texto se ven como comandos: con color, el color `code` y sin los backticks; sin
 * color (NO_COLOR, ARCLI_ASCII) o fuera de una terminal, como siempre.
 */

const CODE = UI_THEME.colors.code;
const COLOR_OFF = '\u001B[39m';
const BOLD_OFF = '\u001B[22m';
const TEXT = 'Corré `arcli config revisar` y después `arcli datos`.';

let stdoutTTY: boolean | undefined;
let stderrTTY: boolean | undefined;
let stdoutColumns: number | undefined;

function setTTY(stdout: boolean, stderr = stdout): void {
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdout });
  Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: stderr });
}

beforeEach(() => {
  stdoutTTY = process.stdout.isTTY;
  stderrTTY = process.stderr.isTTY;
  stdoutColumns = process.stdout.columns;
  vi.stubEnv('NO_COLOR', '');
  vi.stubEnv('FORCE_COLOR', '');
  vi.stubEnv('ARCLI_ASCII', '');
  vi.stubEnv('TERM', 'xterm-256color');
  setTTY(true);
});

afterEach(() => {
  vi.unstubAllEnvs();
  Object.defineProperty(process.stdout, 'isTTY', { configurable: true, value: stdoutTTY });
  Object.defineProperty(process.stderr, 'isTTY', { configurable: true, value: stderrTTY });
  Object.defineProperty(process.stdout, 'columns', { configurable: true, value: stdoutColumns });
});

describe('codeSpans con color', () => {
  it('pinta cada comando con el color code y saca los backticks', () => {
    const result = codeSpans(TEXT);

    expect(result).toBe(`Corré ${CODE}arcli config revisar${COLOR_OFF} y después ${CODE}arcli datos${COLOR_OFF}.`);
    expect(stripAnsi(result)).toBe('Corré arcli config revisar y después arcli datos.');
  });

  it('dentro de un texto pintado, al cerrar el comando vuelve el color de alrededor', () => {
    const warning = UI_THEME.colors.warning;
    const result = codeSpans(toneText('Usá `--monto` acá', 'warning'));

    expect(result).toContain(`${CODE}--monto${COLOR_OFF}${warning} acá`);
    expect(stripAnsi(result)).toBe('Usá --monto acá');
  });

  it('dentro de un texto atenuado, el comando no queda atenuado y el resto sí', () => {
    const result = codeSpans(colorize('Restaurá con `arcli datos restaurar ultima`.', 'muted'));

    expect(result).toContain(`${BOLD_OFF}${CODE}arcli datos restaurar ultima${COLOR_OFF}${UI_THEME.colors.muted}.`);
  });

  it('un backtick suelto o un par partido en dos líneas queda como está', () => {
    expect(codeSpans('un ` suelto')).toBe('un ` suelto');
    expect(codeSpans('abre `acá\ny cierra` acá')).toBe('abre `acá\ny cierra` acá');
  });
});

describe('codeSpans sin color queda como hoy', () => {
  it('con NO_COLOR', () => {
    vi.stubEnv('NO_COLOR', '1');

    expect(codeSpans(TEXT)).toBe(TEXT);
  });

  it('con ARCLI_ASCII', () => {
    vi.stubEnv('ARCLI_ASCII', '1');

    expect(codeSpans(TEXT)).toBe(TEXT);
  });

  it('con TERM=dumb', () => {
    vi.stubEnv('TERM', 'dumb');

    expect(codeSpans(TEXT)).toBe(TEXT);
  });

  it('fuera de una terminal, aunque FORCE_COLOR fuerce los colores', () => {
    setTTY(false);
    vi.stubEnv('FORCE_COLOR', '1');

    expect(codeSpans(TEXT)).toBe(TEXT);
  });

  it('mira la salida del panel: stderr redirigido con stdout en la terminal', () => {
    setTTY(true, false);

    expect(renderForTarget('stderr', () => codeSpans(TEXT))).toBe(TEXT);
    expect(codeSpans(TEXT)).not.toBe(TEXT);
  });
});

/** Todas las líneas de un panel ocupan lo mismo: si el ancho se midiera con los backticks, el borde quedaría corrido. */
function expectAlignedPanel(panel: string): void {
  const widths = new Set(
    panel
      .split('\n')
      .map((line) => visibleWidth(line))
      .filter((width) => width > 0),
  );

  expect(widths.size).toBe(1);
}

describe('paneles', () => {
  it('aviso, error con sugerencia y sugerencia: el comando con color, sin backticks y el borde parejo', () => {
    // Una terminal angosta: las líneas se parten, y se tienen que partir midiendo sin los backticks.
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: 40 });

    const panels = [
      noticePanel('Para volver a la copia de ayer corré `arcli datos restaurar ultima --testing`.'),
      errorPanel('Error', 'Falta el certificado.', [], 'Revisalo con `arcli config revisar`.'),
      tipPanel('Sugerencias', 'Probá `arcli certificado generar --testing` para sacar uno de testing.'),
    ];

    for (const panel of panels) {
      expect(panel).toContain(CODE);
      expect(stripAnsi(panel)).not.toContain('`');
      expectAlignedPanel(panel);
    }
  });

  it('el ancho se mide sin los backticks: una línea que sin ellos entra no se parte', () => {
    Object.defineProperty(process.stdout, 'columns', { configurable: true, value: 40 });

    const width = panelContentWidth('wide');
    // Sin los backticks ocupa width - 1 columnas; con ellos, width + 1.
    const line = `${'a'.repeat(width - 4)} \`ab\``;
    const body = stripAnsi(tipPanel('Sugerencias', line))
      .split('\n')
      .filter((row) => row.includes('a'.repeat(5)));

    expect(body).toHaveLength(1);
    expect(body[0]).toContain(`${'a'.repeat(width - 4)} ab`);
  });

  it('el subtítulo y el pie también', () => {
    const panel = renderPanel({
      borderType: 'sheet',
      content: ['Datos'],
      footer: 'Cambialo con `arcli config`',
      subtitle: 'Sale de `arcli config ruta`',
    });

    expect(stripAnsi(panel)).not.toContain('`');
    expectAlignedPanel(panel);
  });

  it('la leyenda de un listado sí, pero las filas de datos quedan tal cual', () => {
    const panel = listingPanel('Clientes', ['Nombre  `raro`'], { legend: ['Más con `arcli clientes ver`.'] });
    const plain = stripAnsi(panel);

    expect(plain).toContain('`raro`');
    expect(plain).toContain('Más con arcli clientes ver.');
  });

  it('el JSON, el comprobante y el bloque de comandos quedan tal cual', () => {
    const json = '{ "descripcion": "`x`" }';

    expect(stripAnsi(dataPanel('JSON', json))).toContain('`x`');
    expect(stripAnsi(renderPanel({ borderType: 'ticket', content: ['Item `x`'] }))).toContain('`x`');
    expect(stripAnsi(renderPanel({ borderType: 'command', content: ['arcli `x`'] }))).toContain('`x`');
  });

  it('sin color el panel queda igual que antes, con los backticks', () => {
    vi.stubEnv('NO_COLOR', '1');

    const panel = tipPanel('Sugerencias', 'Probá `arcli config revisar`.');

    expect(panel).toContain('`arcli config revisar`');
    expect(panel).not.toContain(CODE);
  });
});

describe('--json', () => {
  it('en una terminal con color, el JSON conserva los backticks de sus textos', () => {
    const output = formatTerminalOutput(renderJson({ sugerencia: 'Corré `arcli config revisar`.' }), { json: true });

    expect(stripAnsi(output)).toContain('"sugerencia": "Corré `arcli config revisar`."');
    expect(output).not.toContain(CODE);
  });
});

describe('datos marcados con literal', () => {
  it('quedan tal cual y no se emparejan con un comando del mismo texto', () => {
    const result = codeSpans(`Nada coincide con "${literal('o`b')}". Mirá todos con \`arcli clientes\`.`);

    expect(result).toBe(`Nada coincide con "o\`b". Mirá todos con ${CODE}arcli clientes${COLOR_OFF}.`);
  });

  it('sin color, literal devuelve el mismo texto, byte por byte', () => {
    vi.stubEnv('NO_COLOR', '1');

    expect(literal('El `Sol`')).toBe('El `Sol`');
  });

  it('las marcas no llegan al JSON', () => {
    expect(renderJson({ aviso: `Ya es tu cliente ${literal('A`B')}.` })).toBe(
      '{\n  "aviso": "Ya es tu cliente A`B."\n}',
    );
  });

  it('un dato de varias líneas en un panel, entero tal cual', () => {
    const panel = tipPanel('Sugerencias', `Domicilio: ${literal('Calle `A`\nPiso `2`')} y \`arcli config\``);

    expect(stripAnsi(panel)).toContain('Calle `A`');
    expect(stripAnsi(panel)).toContain('Piso `2`');
    expect(stripAnsi(panel)).toContain('y arcli config');
  });

  it('las fichas muestran su contenido tal cual', () => {
    const panel = sheetPanel('Cliente', 'Domicilio  Barrio `El Sol`');

    expect(stripAnsi(panel)).toContain('Barrio `El Sol`');
    expect(panel).not.toContain(CODE);
  });
});

describe('estilos alrededor y adentro del comando', () => {
  it('un comando partido en dos líneas sigue en code y después vuelve el color de alrededor', () => {
    const warning = UI_THEME.colors.warning;
    const lines = wrapPlainText(codeSpans(colorize('Corré `arcli config establecer cuit` ahora', 'warning')), 24);

    expect(lines).toHaveLength(2);
    expect(lines[1]?.startsWith(`${warning}${CODE}`) || lines[1]?.startsWith(`${CODE}`)).toBe(true);
    expect(lines[1]).toContain(`${COLOR_OFF}${warning} ahora`);
  });

  it('si el comando trae sus estilos, después se vuelve a lo de alrededor', () => {
    const result = codeSpans(bold('a `x\u001B[22my` b'));

    expect(result).toBe(`\u001B[1ma ${CODE}x\u001B[22my${COLOR_OFF}\u001B[1m b\u001B[22m`);
  });
});

describe('sin terminal, igual que antes', () => {
  it('un aviso partido con FORCE_COLOR a un pipe sale byte por byte como antes', () => {
    setTTY(false);
    vi.stubEnv('FORCE_COLOR', '1');

    const message = 'Para volver a la copia de ayer corré `arcli datos restaurar ultima --testing` cuando quieras.';
    const before = renderPanel({
      borderType: 'note',
      content: toneText(wrapBalancedText(message, panelContentWidth('compact')).join('\n'), 'info'),
      contentAlign: 'center',
      titleColor: 'info',
      width: 'compact',
    });

    expect(noticePanel(message)).toBe(before);
  });
});
