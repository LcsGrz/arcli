// Genera docs/assets/demo/pdf-factura.png con datos ficticios (no consulta ARCA).
// Requiere macOS (qlmanage) para pasar el PDF a PNG:
//   TSX_TSCONFIG_PATH=tsconfig.typecheck.json node --import tsx scripts/demo/pdf-sample.mts
import { execFileSync } from 'node:child_process';
import { renameSync } from 'node:fs';
import { dirname } from 'node:path';

import { generateSamplePdf } from '../pdf/pdf-ejemplo';

const path = await generateSamplePdf();

// El PDF queda en una subcarpeta por CUIT: qlmanage deja el PNG en la carpeta que se le indica.
execFileSync('qlmanage', ['-t', '-s', '1000', '-o', dirname(path), path], { stdio: 'ignore' });
renameSync(`${path}.png`, 'docs/assets/demo/pdf-factura.png');
console.log('Listo: docs/assets/demo/pdf-factura.png');
