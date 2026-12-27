import { basename, join, resolve } from 'node:path';

import { arcaDateToIsoDate, formatDateAsArcaDate } from '../../lib/dates/arca-date';
import { formatShellCommand } from '../../lib/shell/shell-argument';
import { type ArcliConfig, isEquivalentCommandShown } from '../../modules/config/config.schemas';
import { type ExportContent, exportFileName, type ExportFormat } from '../../modules/export-file/export-file';
import { BACK, type Back } from '../../modules/interactive/wizard';
import type { VoucherDateRange } from '../../modules/vouchers/voucher-series';
import { systemClock } from '../../services/time/system-clock';
import { attentionPanel, writeTerminalOutput } from '../../ui';
import { confirmChange } from '../confirm-below';
import { exportFileData, leftoverNotices, writeExportFile } from '../export-file';
import { writeLocalDataNotices } from '../local-records';

import { askDestinationFolder } from './destination-folder';
import { equivalentCommandPanel } from './equivalent-command-panel';
import { chooseStep } from './prompts';

interface ExportStep {
  /** El comando que muestra lo mismo: se le suma `--exportar`. */
  readonly command: string;
  readonly config: Pick<ArcliConfig, 'asistente'>;
  readonly content: ExportContent;
  /** Cómo arranca el nombre del archivo: `clientes`. */
  readonly name: string;
  /** Los días que van en el nombre; sin indicarlos, hoy. */
  readonly range?: VoucherDateRange;
  /** Lo que se muestra cuando ya está escrito. */
  readonly text: (file: string) => string;
}

function today(): VoucherDateRange {
  const day = arcaDateToIsoDate(formatDateAsArcaDate(systemClock.now()));

  return { desde: day, hasta: day };
}

/**
 * "Exportar", igual en todas las pantallas que lo tienen: el formato y la carpeta; si el archivo ya está, pregunta si
 * reemplazarlo. Devuelve el comando que hace lo mismo, que ya se mostró, o `undefined` si no se escribió nada.
 */
export async function exportFileFlow({
  command,
  config,
  content,
  name,
  range = today(),
  text,
}: ExportStep): Promise<string | undefined> {
  let format: ExportFormat = 'xlsx';

  for (;;) {
    const chosen: Back | ExportFormat = await chooseStep<ExportFormat>(
      '¿En qué formato?',
      [
        { description: 'Para sumar, ordenar y filtrar', name: 'Excel (.xlsx)', value: 'xlsx' },
        { description: 'Para otra planilla u otro sistema', name: 'CSV', value: 'csv' },
        { description: 'Para usar en otro programa', name: 'JSON', value: 'json' },
      ],
      format,
    );

    if (chosen === BACK) {
      return undefined;
    }

    format = chosen;

    const folder = await askDestinationFolder();

    if (folder === BACK) {
      continue;
    }

    const file = join(resolve(folder), exportFileName(name, range, format));
    const data = exportFileData(format, content);
    let written = writeExportFile(file, data, false);
    const replace = written.kind === 'exists';

    if (replace) {
      const confirmed = await confirmChange(
        attentionPanel('Reemplazar archivo', `Ya existe ${basename(written.path)} en esa carpeta.`),
        '¿Lo reemplazamos?',
        'Sí, reemplazar',
        'No, dejar el que está',
        'No se reemplazó nada: el archivo sigue como estaba.',
      );

      if (!confirmed) {
        return undefined;
      }

      written = writeExportFile(file, data, true);
    }

    writeTerminalOutput(text(written.path));
    writeLocalDataNotices(leftoverNotices(written.leftovers));

    const flags = ['--exportar', written.path, ...(replace ? ['--reemplazar'] : [])];
    const equivalent = `${command} ${formatShellCommand(flags, process.platform)}`;

    if (isEquivalentCommandShown(config)) {
      writeTerminalOutput(equivalentCommandPanel(equivalent));
    }

    return equivalent;
  }
}
