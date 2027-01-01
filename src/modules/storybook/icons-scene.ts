import { moreHint, sectionHeading } from '../../ui/components';
import { type ActionIcon, colorize, uiSymbol, withIcon } from '../../ui/primitives';
import { UI_THEME, type UiSymbolName } from '../../ui/theme';

/*
 * La escena `iconos` del storybook: todos los simbolos del tema juntos, para evaluarlos. La lista sale de
 * `UI_THEME.symbols`; aca solo va lo que el tema no dice (para que es, donde se usa y un ejemplo del asistente), y un
 * simbolo nuevo sin su descripcion no compila.
 */

type SymbolGroup = 'lista' | 'lote' | 'teclas' | 'texto';

interface IconNote {
  readonly use: string;
  readonly where: string;
}

/** Un icono de boton: sus ejemplos son el texto de botones que existen, y se dibujan con `withIcon`. */
interface ButtonNote extends IconNote {
  readonly buttons: readonly string[];
}

interface SymbolNote extends IconNote {
  readonly example: string;
  readonly group: SymbolGroup;
}

type IconNotes = Readonly<Record<ActionIcon, ButtonNote> & Record<Exclude<UiSymbolName, ActionIcon>, SymbolNote>>;

/** Los grupos que no son de botones, en el orden en que salen. */
const GROUPS: ReadonlyArray<readonly [SymbolGroup, string]> = [
  ['lista', 'Listas y selección'],
  ['lote', 'Lotes'],
  ['teclas', 'Teclas y lo que queda afuera'],
  ['texto', 'Texto y datos'],
];

/** En una funcion: los ejemplos usan otros simbolos, que cambian con ARCLI_ASCII. */
function iconNotes(): IconNotes {
  const ellipsis = uiSymbol('ellipsis');

  return {
    add: {
      use: 'Agrega algo, a tus datos guardados o a la lista',
      where: 'Botones',
      buttons: ['Importar de ARCA', 'Guardarlo como cliente'],
    },
    arrow: {
      use: 'Lleva a otro lado; también marca la ruta de un menú',
      where: 'Botones y textos',
      buttons: ['Mandar por email', 'Ver el cliente'],
    },
    back: { use: 'Vuelve a la pantalla anterior', where: 'Al pie de las listas', buttons: ['Volver'] },
    batchCurrent: {
      example: `${uiSymbol('batchKept')} ${uiSymbol('batchCurrent')} ${uiSymbol('batchKept')}  3 se emiten`,
      group: 'lote',
      use: 'El comprobante que se está viendo, que se emite',
      where: 'Paginador de la vista del lote',
    },
    batchCurrentSkipped: {
      example: `${uiSymbol('batchKept')} ${uiSymbol('batchCurrentSkipped')} ${uiSymbol('batchKept')}  2 se emiten`,
      group: 'lote',
      use: 'El comprobante que se está viendo, sacado del lote',
      where: 'Paginador de la vista del lote',
    },
    batchKept: {
      example: `${uiSymbol('batchKept')} ${uiSymbol('batchKept')} ${uiSymbol('batchKept')}  3 se emiten`,
      group: 'lote',
      use: 'Comprobante que se emite',
      where: 'Paginador del lote',
    },
    batchOk: {
      example: `${uiSymbol('batchOk')} una línea del resumen del lote`,
      group: 'lote',
      use: 'Salió bien',
      where: 'Resultado del lote',
    },
    batchPending: {
      example: `${uiSymbol('batchPending')} una línea del resumen del lote`,
      group: 'lote',
      use: 'Quedó sin emitir',
      where: 'Resultado del lote',
    },
    batchProblem: {
      example: `${uiSymbol('batchProblem')} una línea del resumen del lote`,
      group: 'lote',
      use: 'Tuvo problemas',
      where: 'Resultado del lote',
    },
    batchSkipped: {
      example: `${uiSymbol('batchKept')} ${uiSymbol('batchSkipped')} ${uiSymbol('batchKept')}  2 se emiten`,
      group: 'lote',
      use: 'Sacado del lote, no se emite',
      where: 'Paginador y resultado del lote',
    },
    batchWarning: {
      example: `${uiSymbol('batchWarning')} una línea del resumen del lote`,
      group: 'lote',
      use: 'Salió con avisos',
      where: 'Resultado del lote',
    },
    bullet: {
      example: `mover ${uiSymbol('bullet')} elegir`,
      group: 'texto',
      use: 'Viñeta, y separa una tecla de otra',
      where: 'Listas y ayuda de teclas',
    },
    check: {
      use: 'Confirma, termina el paso o sigue (también lo que borra)',
      where: 'Botones y chequeos correctos',
      buttons: ['Sí, emitir ahora', 'Listo'],
    },
    cross: {
      use: 'El "No": deja como está, vuelve o lo deja para después',
      where: 'Botones',
      buttons: ['No, dejar sin emitir', 'No, volver'],
    },
    dash: {
      example: `Descripción ${uiSymbol('dash')} Flete`,
      group: 'texto',
      use: 'Separa un dato de su valor actual',
      where: 'Listas para modificar datos',
    },
    done: {
      example: `${uiSymbol('done')} ¿Emitimos? Sí, emitir ahora`,
      group: 'lista',
      use: 'Pregunta ya respondida',
      where: 'Todas las preguntas del asistente',
    },
    download: {
      use: 'Deja un archivo',
      where: 'Botones',
      buttons: ['Generar el PDF', 'Exportar'],
    },
    edit: {
      use: 'Edita, suma datos a lo que se carga o pide otro',
      where: 'Botones',
      buttons: ['Modificar los ítems', 'No, editar datos'],
    },
    ellipsis: {
      example: `Cargar más${ellipsis}`,
      group: 'texto',
      use: 'Texto recortado, o algo que sigue',
      where: 'Listas, tablas y esperas',
    },
    keyBackspace: {
      example: `${uiSymbol('keyBackspace')} borrar`,
      group: 'teclas',
      use: 'La tecla de borrar',
      where: 'Ayuda de teclas',
    },
    keyCommand: {
      example: `${uiSymbol('keyCommand')}V`,
      group: 'teclas',
      use: 'La tecla Comando de una Mac',
      where: 'Mandar por WhatsApp, para pegar el PDF',
    },
    keyEnter: {
      example: `${uiSymbol('keyEnter')} elegir`,
      group: 'teclas',
      use: 'La tecla Enter',
      where: 'Ayuda de teclas',
    },
    keysMove: {
      example: `${uiSymbol('keysMove')} mover`,
      group: 'teclas',
      use: 'Flechas arriba y abajo',
      where: 'Ayuda de teclas',
    },
    keysSide: {
      example: `${uiSymbol('keysSide')} cambiar de bloque`,
      group: 'teclas',
      use: 'Flechas a los costados',
      where: 'Lote, monotributo y storybook',
    },
    moreAbove: {
      example: moreHint('above', { hidden: 3, text: 'más' }),
      group: 'teclas',
      use: 'Hay más arriba',
      where: 'Listas que se desplazan',
    },
    moreBelow: {
      example: moreHint('below', { hidden: 12, text: 'más' }),
      group: 'teclas',
      use: 'Hay más abajo',
      where: 'Listas que se desplazan',
    },
    moreLeft: {
      example: moreHint('left', { hidden: 12 }),
      group: 'teclas',
      use: 'Hay más a la izquierda',
      where: 'Paginador y columnas',
    },
    moreRight: {
      example: moreHint('right', { text: 'cuota mensual' }),
      group: 'teclas',
      use: 'Hay más a la derecha',
      where: 'Paginador y columnas',
    },
    pointer: {
      example: `${uiSymbol('pointer')} tu categoría`,
      group: 'lista',
      use: 'Dónde está el cursor; también marca lo tuyo',
      where: 'Listas, monotributo y CUIT en uso',
    },
    removeMark: {
      example: `${uiSymbol('removeMark')} Flete`,
      group: 'lista',
      use: 'Fila marcada para borrar',
      where: 'Ítems y alícuotas cargados',
    },
    retry: {
      use: 'Vuelve a intentar lo que falló',
      where: 'Botones',
      buttons: ['Volver a consultar', 'Sí, de nuevo'],
    },
    rule: {
      example: uiSymbol('rule').repeat(24),
      group: 'texto',
      use: 'Regla entre los bloques de un listado',
      where: 'Buscar un comprobante',
    },
    selected: {
      example: `${uiSymbol('selected')} Domicilio`,
      group: 'lista',
      use: 'Opción marcada',
      where: 'Listas para marcar varias',
    },
    separator: {
      example: `Libro IVA ${uiSymbol('separator')} ventas`,
      group: 'texto',
      use: 'Separa datos en una línea',
      where: 'Títulos, filas y barra de estado',
    },
    squared: {
      example: `Superficie: 30 m${uiSymbol('squared')}`,
      group: 'texto',
      use: 'Metros cuadrados',
      where: 'Categorías del monotributo',
    },
    swatch: {
      example: `${uiSymbol('swatch').repeat(6)}  arca`,
      group: 'texto',
      use: 'La muestra de un color del tema',
      where: '`arcli temas`',
    },
    unselected: {
      example: `${uiSymbol('unselected')} Domicilio`,
      group: 'lista',
      use: 'Opción sin marcar',
      where: 'Listas para marcar varias',
    },
  };
}

/** @internal Los textos de botones de ejemplo: el test comprueba que existan en la app. */
export function buttonExamples(): string[] {
  return Object.values(iconNotes()).flatMap((note: ButtonNote | SymbolNote) => ('buttons' in note ? note.buttons : []));
}

function iconBlock(name: UiSymbolName, notes: IconNotes): string {
  const note: ButtonNote | SymbolNote = notes[name];
  const isAction = (icon: UiSymbolName): icon is ActionIcon => 'buttons' in notes[icon];
  const examples = isAction(name)
    ? notes[name].buttons.map((text) => withIcon(name, text)).join('    ')
    : notes[name].example;

  return [
    `${uiSymbol(name)}  ${name}  ${colorize(`(ASCII: ${UI_THEME.symbols[name].ascii})`, 'muted')}`,
    `   ${note.use}`,
    `   ${colorize('Dónde:', 'muted')} ${note.where}`,
    `   ${colorize('Ejemplo:', 'muted')} ${examples}`,
  ].join('\n');
}

/** Las secciones de la escena: primero los botones, despues el resto por grupo, cada uno en el orden del tema. */
export function buildIconSections(): string[] {
  const notes = iconNotes();
  const names = Object.keys(UI_THEME.symbols).filter((name): name is UiSymbolName => name in notes);
  const section = (title: string, includes: (note: ButtonNote | SymbolNote) => boolean) => [
    sectionHeading(title),
    ...names.filter((name) => includes(notes[name])).map((name) => iconBlock(name, notes)),
  ];

  return [
    ...section('Botones', (note) => 'buttons' in note),
    ...GROUPS.flatMap(([group, title]) => section(title, (note) => 'group' in note && note.group === group)),
  ];
}
