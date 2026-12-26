import { findBase16Theme, THEME_NAMES } from '../lib/themes/themes';
import { THEME_VARIANT_LABELS } from '../modules/config/theme-name';
import {
  attentionNoticesPanel,
  colorize,
  commandPanel,
  errorListPanel,
  formatTableRows,
  listingPanel,
  markRow,
  noticePanel,
  panelContentWidth,
  renderKeyValueRows,
  sheetPanel,
  statusBar,
  testingBanner,
  themeSwatch,
  uiSymbol,
  withTheme,
} from '../ui';

/** Lo que se dice de cada tema, en `arcli temas`, su JSON y la lista del asistente. */
export function describeTheme(name: string): { author: string; label: string; name: string } {
  const theme = findBase16Theme(name);
  const variant = theme?.variant ?? 'terminal';

  return {
    author: theme?.author ?? 'ARCLI',
    label: THEME_VARIANT_LABELS[variant],
    name,
  };
}

export function serializeThemes(inUse: string): object {
  return {
    enUso: inUse,
    temas: THEME_NAMES.map((name) => {
      const { author, label } = describeTheme(name);

      return { autor: author, enUso: name === inUse, fondo: label, nombre: name };
    }),
  };
}

export function formatThemesAsText(inUse: string): string {
  const cells = THEME_NAMES.map((name) => [
    name,
    describeTheme(name).label,
    themeSwatch(name),
    name === inUse ? `${uiSymbol('check')} en uso` : '',
  ]);
  const { header, rows } = formatTableRows(['Tema', 'Fondo', 'Muestra', ''], cells);
  const width = panelContentWidth('wide');

  return listingPanel(
    'Temas de colores',
    [header, ...rows.map((row, index) => (THEME_NAMES[index] === inUse ? markRow(row, width) : row))],
    {
      legend: [
        'Miralo antes con `arcli temas probar <nombre>` y elegilo con `arcli temas usar <nombre>`.',
        'ARCLI no pinta el fondo: elegí uno claro u oscuro como tu terminal.',
      ],
    },
  );
}

/** Pantallas de ejemplo con los colores de `name`, sin guardarlo. No emite ni consulta nada. */
export function formatThemeSample(name: string): string {
  return withTheme(name, () =>
    [
      statusBar(
        [{ text: 'Ana Gómez' }, { text: 'PV 3' }],
        [
          { color: 'success', text: 'ARCA FUNCIONANDO' },
          { color: 'testing', text: 'TESTING' },
        ],
        { rightSeparator: 'rule' },
      ),
      statusBar([{ text: 'Ana Gómez' }], [{ color: 'production', text: 'PRODUCCIÓN' }]),
      testingBanner(),
      sheetPanel(
        `Tema ${name}`,
        renderKeyValueRows([
          ['Receptor', 'Juan Pérez'],
          ['Total', '$ 15.000,00'],
          ['Alias', colorize('sin alias', 'muted')],
        ]),
        { footer: 'APROBADO', tone: 'success' },
      ),
      attentionNoticesPanel('Avisos', ['Así se ve una observación de ARCA. Mirá `arcli config revisar`.']),
      errorListPanel('Error', colorize('Así se ve un rechazo de ARCA.', 'danger')),
      commandPanel('Esto equivale a:', 'arcli fc --monto 15000'),
      noticePanel('Guardado.', 'success'),
    ].join('\n\n'),
  );
}
