import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import { itemsFromJson } from '../../vouchers/voucher-item.json-input';
import { sumExportItems } from '../export.items';
import { readExportJsonInput } from '../export.json-input';

/**
 * Los JSON de `ejemplos/` son la plantilla de `--cargar` de la factura de exportacion: tienen que pasar el
 * schema estricto y traer los datos obligatorios, porque se copian tal cual. Los `lote-*.json` son lotes de
 * Factura C: los prueba `src/cli/commands/__tests__/example-batches.test.ts`.
 */
const EXAMPLES_DIR = fileURLToPath(new URL('../../../../ejemplos/', import.meta.url));
const FILES = readdirSync(EXAMPLES_DIR).filter((file) => file.endsWith('.json') && !file.startsWith('lote-'));

describe('ejemplos de factura de exportacion', () => {
  it('tiene al menos un JSON para --cargar', () => {
    expect(FILES.length).toBeGreaterThan(0);
  });

  it.each(FILES)('%s pasa el schema de --cargar y el total sale de los items', (file) => {
    const input = readExportJsonInput(JSON.parse(readFileSync(join(EXAMPLES_DIR, file), 'utf8')));
    const items = itemsFromJson(input.items ?? []);

    // `montoTotal` y `monto` se sacan en la 3.0.0: la plantilla no los usa.
    expect(input.montoTotal).toBeUndefined();
    expect(input.monto).toBeUndefined();
    expect(input.cliente?.trim()).toBeTruthy();
    expect(input.domicilioCliente?.trim()).toBeTruthy();
    expect(input.paisDestino).toBeDefined();
    expect(items.length).toBeGreaterThan(0);
    expect(sumExportItems(items)).toBeGreaterThan(0);
  });
});
