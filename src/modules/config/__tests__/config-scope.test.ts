import { describe, expect, it } from 'vitest';
import type { z } from 'zod';

import { arcliConfigSchema } from '../config.schemas';
import { STORED_SCOPES } from '../config-key-table';
import { issuerSettings, withUserSettings } from '../config-scope';

/** Las rutas de los datos del esquema: una lista es un dato entero, y un grupo, sus datos. */
function schemaPaths(schema: z.core.$ZodType, path: readonly string[] = []): string[] {
  const def = schema._zod.def as {
    innerType?: z.core.$ZodType;
    out?: z.core.$ZodType;
    shape?: Record<string, z.core.$ZodType>;
    type: string;
  };

  if (def.type === 'object' && def.shape) {
    return Object.entries(def.shape).flatMap(([key, inner]) => schemaPaths(inner, [...path, key]));
  }

  return def.innerType ? schemaPaths(def.innerType, path) : [path.join('.')];
}

const SAVED = {
  asistente: { comandoEquivalente: false, ofrecerGuardarCliente: false },
  cert: { testing: '/c.pem' },
  claveNueva: { activa: true },
  comprobantesPorLista: 7,
  copias: false,
  cuentas: [{ cbu: '0110599520000012345678', nombre: 'galicia' }],
  cuit: '20111111112',
  emisor: { razonSocial: 'Ana' },
  filasPorLista: 20,
  output: { brutoPorDefecto: true, emitirPorDefecto: true, jsonPorDefecto: true },
  tema: 'dracula',
};

describe('de quién es cada dato de la config', () => {
  it('cada dato del esquema dice de qué lado va: uno nuevo se suma a la tabla de claves', () => {
    expect([...STORED_SCOPES.keys()].sort()).toEqual(schemaPaths(arcliConfigSchema).sort());
  });

  it('de quien usa ARCLI son solo estos', () => {
    expect([...STORED_SCOPES].filter(([, scope]) => scope === 'user').map(([path]) => path)).toEqual([
      'filasPorLista',
      'output.jsonPorDefecto',
      'output.brutoPorDefecto',
      'asistente.comandoEquivalente',
      'asistente.ofrecerGuardarCliente',
      'copias',
      'tema',
      'mcp.confirmacion',
      'comprobantesPorLista',
    ]);
  });

  it('separa sin perder nada: `emitir` va con el CUIT, `json` y `bruto` no, y lo desconocido va con el CUIT', () => {
    expect(withUserSettings({}, SAVED)).toEqual({
      asistente: SAVED.asistente,
      comprobantesPorLista: 7,
      copias: false,
      filasPorLista: 20,
      output: { brutoPorDefecto: true, jsonPorDefecto: true },
      tema: 'dracula',
    });
    expect(issuerSettings(SAVED)).toEqual({
      cert: SAVED.cert,
      claveNueva: SAVED.claveNueva,
      cuentas: SAVED.cuentas,
      cuit: SAVED.cuit,
      emisor: SAVED.emisor,
      output: { emitirPorDefecto: true },
    });
    expect(withUserSettings(issuerSettings(SAVED), withUserSettings({}, SAVED))).toEqual(SAVED);
  });

  it('un grupo roto a mano no se pierde: sigue con el CUIT, donde se ve el error', () => {
    const broken = { asistente: 'roto', cuit: '20111111112', output: 5 };

    expect(withUserSettings(issuerSettings(broken), withUserSettings({}, broken))).toEqual(broken);
  });
});
