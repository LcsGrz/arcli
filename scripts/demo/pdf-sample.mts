// Genera docs/assets/demo/pdf-factura.png con datos ficticios (no consulta ARCA).
// Requiere el plugin de PDF instalado (`arcli pdf instalar`) y macOS (qlmanage) para pasar el PDF a PNG:
//   node --import tsx scripts/demo/pdf-sample.mts
import { execFileSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { withConfigService } from '../../src/cli/config-service';
import { generateSamplePdf } from '../pdf/pdf-ejemplo';

const pluginPath =
  process.env.ARCLI_PDF_PLUGIN ??
  join(
    withConfigService((service) => service.getPluginsPath()),
    'pdf',
  );

const path = await generateSamplePdf(pluginPath);

// El PDF queda en una subcarpeta por CUIT: qlmanage deja el PNG en la carpeta que se le indica.
execFileSync('qlmanage', ['-t', '-s', '1000', '-o', dirname(path), path], { stdio: 'ignore' });
renameSync(`${path}.png`, 'docs/assets/demo/pdf-factura.png');
console.log('Listo: docs/assets/demo/pdf-factura.png');
