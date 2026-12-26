import {
  createPrompt,
  isBackspaceKey,
  isEnterKey,
  isSpaceKey,
  makeTheme,
  useKeypress,
  usePrefix,
  useState,
} from '@inquirer/core';

import {
  type RowEdits,
  rowEditsOf,
  type RowMarks,
  toggleEditMark,
  toggleRemoveMark,
} from '../../modules/interactive/row-marks';
import { BACK, type Back } from '../../modules/interactive/wizard';
import { renderRowActionsList, type RowActionsListRow, uiSymbol } from '../../ui';

import { cursorRows, isCursorKey, useListCursor } from './list-cursor';
import { promptColors } from './prompt-theme';
import { CURSOR_HIDE, type HelpKey } from './terminal';

/** Sin ancho conocido (un pipe, los tests), el de una terminal comun. */
const DEFAULT_WIDTH = 80;

interface RowActionsListStyle {
  readonly style: {
    readonly keysHelpTip: (keys: HelpKey[]) => string;
  };
}

export interface RowActionsListConfig {
  readonly addLabel: string;
  readonly backLabel: string;
  readonly message: string;
  /** Las filas que quedan como minimo: Backspace no deja marcar para borrar mas alla de eso. */
  readonly minRows: number;
  /** Por que no se puede borrar, si se intenta dejar menos de `minRows`. */
  readonly minRowsNotice: string;
  readonly pageSize: number;
  /** `canSave`: la fila se puede marcar para guardar con G (los ítems escritos, no los de otras listas). */
  readonly rows: ReadonlyArray<Omit<RowActionsListRow, 'mark' | 'save'> & { readonly canSave?: boolean }>;
  /** Columnas disponibles; por defecto, las de la terminal. */
  readonly width?: number;
  readonly theme: {
    readonly prefix?: { readonly done: string; readonly idle: string };
    readonly spinner?: { readonly frames: string[]; readonly interval: number };
    readonly style: RowActionsListStyle['style'] & { readonly message?: (text: string, status: string) => string };
  };
}

/**
 * Lista con acciones por fila (NAV-10): espacio marca una fila para modificarla, Backspace para borrarla (otro
 * Backspace la desmarca) y Enter aplica lo marcado, o sigue sin marcas. Enter sobre "Agregar", un boton separado de la
 * lista, aplica lo marcado y agrega una fila. "Volver" queda fijo debajo, como en la seleccion multiple. Las marcas son de `modules/interactive/row-marks`; el dibujo, de
 * `renderRowActionsList`.
 */
export const rowActionsList = createPrompt(
  (config: RowActionsListConfig, done: (value: Back | RowEdits) => void): string => {
    const theme = makeTheme<RowActionsListStyle>(promptColors(), config.theme);
    const [status, setStatus] = useState<'done' | 'idle'>('idle');
    const [marks, setMarks] = useState<RowMarks>(() => config.rows.map(() => undefined));
    const [saves, setSaves] = useState<readonly number[]>([]);
    const { active, move } = useListCursor(0);
    const [notice, setNotice] = useState<string | undefined>(undefined);
    const prefix = usePrefix({ status, theme });
    const addIndex = config.rows.length;
    const backIndex = addIndex + 1;

    useKeypress((key) => {
      setNotice(undefined);

      if (isEnterKey(key)) {
        setStatus('done');
        done(active === backIndex ? BACK : rowEditsOf(marks, active === addIndex, saves));
      } else if (isCursorKey(key)) {
        move(key, cursorRows(backIndex + 1));
      } else if (key.name === 'g' && config.rows[active]?.canSave) {
        setSaves(saves.includes(active) ? saves.filter((index) => index !== active) : [...saves, active]);
      } else if (isSpaceKey(key)) {
        if (active < addIndex) {
          setMarks(toggleEditMark(marks, active));
        }
      } else if (isBackspaceKey(key) && active < addIndex) {
        const next = toggleRemoveMark(marks, active, config.minRows);

        if (next) {
          setMarks(next);
        } else {
          setNotice(config.minRowsNotice);
        }
      }
    });

    const message = theme.style.message(config.message, status);

    if (status === 'done') {
      return [prefix, message].filter(Boolean).join(' ');
    }

    const list = renderRowActionsList({
      active,
      addLabel: config.addLabel,
      backLabel: config.backLabel,
      highlight: theme.style.highlight,
      notice,
      pageSize: config.pageSize,
      rows: config.rows.map((row, index) => ({ ...row, mark: marks[index], save: saves.includes(index) })),
      width: config.width ?? (process.stdout.columns || DEFAULT_WIDTH),
    });
    const help = theme.style.keysHelpTip([
      ['↑↓', 'navigate'],
      ['espacio', 'modificar'],
      [uiSymbol('keyBackspace'), 'borrar'],
      ...(config.rows.some((row) => row.canSave) ? [['g', 'guardar'] as HelpKey] : []),
      // Sin marcas, Enter sigue: que se vea que se puede avanzar sin tocar nada.
      [uiSymbol('keyEnter'), marks.some(Boolean) || saves.length > 0 ? 'aplicar' : 'seguir'],
    ]);
    const lines = [[prefix, message].filter(Boolean).join(' '), ...list, ' ', help];

    return `${lines.join('\n').trimEnd()}${CURSOR_HIDE}`;
  },
);
