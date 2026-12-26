import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { noticePanel } from '../../../ui/components';
import { stripAnsi } from '../../../ui/primitives';
import {
  formatLocalDataBackupsAsText,
  formatLocalRestoreAsText,
  formatLocalRestorePlanAsText,
} from '../local-data-backups.presenter';
import type { LocalRestorePlan } from '../local-data-restore';

import { backupView, FOLDER } from './local-data-port.fixtures';

/**
 * DATOS-1 (docs/backlog/diseno-libro-1-4.md, "Comandos"): el texto de `arcli datos copias` y de `arcli datos
 * restaurar` (la confirmación y el resultado), que también usa el asistente.
 */

/** El texto sin color ni bordes, con los espacios juntos; el separador `·` también en ASCII (`-`). */
const plain = (text: string) =>
  stripAnsi(text)
    .replace(/[│┃║╏╎┊▎─┌┐└┘╭╮╰╯\s]+/g, ' ')
    .replace(/ - /g, ' · ');

const TESTING = { base: 'comprobantes', environment: 'testing' } as const;
const COPY_27 = backupView('comprobantes-2026-11-27-120000.db', '2026-11-27T15:00:00.000Z');
const MIGRATION_25 = backupView(
  'comprobantes-2026-11-25-120000-antes-de-1001.db',
  '2026-11-25T15:00:00.000Z',
  'migration',
);

describe('el texto de arcli datos copias (DATOS-1)', () => {
  // Agrupadas por tipo, en una tabla con las mismas columnas en cada grupo (galería de la 2.7, `copias-agrupadas`).
  it('cada copia con su nombre, fecha y hora argentina y tamaño, agrupadas por tipo, en el orden que llegan', () => {
    const shown = plain(formatLocalDataBackupsAsText(TESTING, [COPY_27, MIGRATION_25], true));

    expect(shown).toContain('COPIAS · COMPROBANTES · TESTING');
    expect(shown).toContain('Diarias Copia Hecha Tamaño comprobantes-2026-11-27-120000.db 27/11/2026 12:00 2 KB');
    expect(shown).toContain(
      'Antes de actualizar ARCLI Copia Hecha Tamaño comprobantes-2026-11-25-120000-antes-de-1001.db 25/11/2026 12:00 2 KB',
    );
    expect(shown.indexOf('2026-11-27')).toBeLessThan(shown.indexOf('2026-11-25'));
    // Con el entorno: sin él, restaurar usaría el de la config.
    expect(shown).toContain('`arcli datos restaurar <copia> --testing`');
    expect(shown).not.toContain('ana-ficticia');
  });

  it('las de clientes: una tabla con el tipo en una columna (galería de la 2.7, `copias-clientes-tabla`)', () => {
    const clients = { ...COPY_27, path: join(FOLDER, 'copias', 'clientes-2026-11-27-120000.db') };
    const shown = plain(formatLocalDataBackupsAsText({ base: 'clientes' }, [clients], true));

    expect(shown).toContain('Copia Hecha Tipo Tamaño clientes-2026-11-27-120000.db 27/11/2026 12:00 diaria 2 KB');
    expect(shown).not.toContain('Diarias');
  });

  // Revisión de #362: a 40 columnas el nombre (33 col) entra en el panel; con la sangría del grupo se partía.
  it('a 40 columnas, en dos líneas, el nombre de la copia va entero, sin la sangría del grupo', () => {
    process.stdout.columns = 40;

    try {
      const lines = stripAnsi(formatLocalDataBackupsAsText(TESTING, [COPY_27], true)).split('\n');

      expect(lines.some((line) => line.includes('comprobantes-2026-11-27-120000.db'))).toBe(true);
      expect(lines.every((line) => line.length <= 40)).toBe(true);
    } finally {
      process.stdout.columns = undefined as never;
    }
  });

  it('sin copias: lo dice y cuándo se hace la primera', () => {
    expect(plain(formatLocalDataBackupsAsText(TESTING, [], true))).toContain(
      'Todavía no hay copias de comprobantes de testing: la primera se hace al emitir o consultar.',
    );
    expect(plain(formatLocalDataBackupsAsText({ base: 'clientes' }, [], true))).toContain(
      'Todavía no hay copias de clientes e ítems: la primera se hace al guardar un cliente o un ítem.',
    );
    expect(plain(formatLocalDataBackupsAsText({ base: 'recibidos', environment: 'produccion' }, [], true))).toContain(
      'recibidos de producción: la primera se hace al importarlos.',
    );
  });

  it.each([true, false])('de recibidos en testing no promete una copia: solo se importan en producción', (enabled) => {
    expect(plain(formatLocalDataBackupsAsText({ base: 'recibidos', environment: 'testing' }, [], enabled))).toMatch(
      /No hay copias de .*recibidos de testing: solo se importan en producción\./,
    );
  });

  it('sin copias y con copias apagada: cómo prenderla', () => {
    expect(plain(formatLocalDataBackupsAsText(TESTING, [], false))).toContain('`arcli config establecer copias si`');
  });

  // El aviso gris de toda lista vacía (design system, "Un tipo, un componente").
  it('sin copias, el aviso sale en gris', () => {
    vi.stubEnv('FORCE_COLOR', '1');
    onTestFinished(() => {
      vi.unstubAllEnvs();
    });

    expect(formatLocalDataBackupsAsText(TESTING, [], true)).toBe(
      noticePanel(
        'Todavía no hay copias de comprobantes de testing: la primera se hace al emitir o consultar.',
        'muted',
      ),
    );
  });
});

describe('la confirmación de arcli datos restaurar (DATOS-1)', () => {
  const plan = (overrides: Partial<LocalRestorePlan> = {}): LocalRestorePlan => ({
    backup: COPY_27,
    currentExists: true,
    database: TESTING,
    savedAfter: 3,
    ...overrides,
  });

  it('la copia y su fecha, que la actual queda apartada, lo guardado después y cerrar los otros ARCLI', () => {
    const shown = plain(formatLocalRestorePlanAsText(plan()));

    expect(shown).toContain('comprobantes-2026-11-27-120000.db');
    expect(shown).toContain('27/11/2026 12:00 · diaria');
    expect(shown).toContain('comprobantes.reemplazada-<día>-<hora>.db: no se borra');
    expect(shown).toMatch(/\b3 comprobantes se guardaron después de la copia/);
    expect(shown).toContain('`arcli consultar`');
    expect(shown).toMatch(/otros ARCLI/);
  });

  it('de clientes: los creados, cambiados o eliminados, sin consultar', () => {
    const shown = plain(
      formatLocalRestorePlanAsText(
        plan({
          backup: backupView('clientes-2026-11-26-120000.db', '2026-11-26T15:00:00.000Z'),
          database: { base: 'clientes' },
          savedAfter: 1,
        }),
      ),
    );

    expect(shown).toContain('Clientes e ítems (ambos entornos)');
    expect(shown).toContain('clientes.reemplazada-');
    expect(shown).toContain(
      '1 cliente o ítem se creó, cambió o eliminó después de la copia: queda solo en la apartada.',
    );
    expect(shown).not.toContain('consultar');
  });

  it.each([
    [{ currentExists: false, savedAfter: 0 }, 'Todavía no hay base: se crea desde la copia.'],
    [{ savedAfter: 0 }, 'Después de la copia no se guardó nada más.'],
    [{ savedAfter: undefined }, 'no sabemos cuánto se guardó después de la copia'],
  ])('%o: %s', (overrides, expected) => {
    expect(plain(formatLocalRestorePlanAsText(plan(overrides)))).toContain(expected);
  });

  it('sin base no dice que aparta nada', () => {
    expect(plain(formatLocalRestorePlanAsText(plan({ currentExists: false })))).not.toContain('reemplazada');
  });

  // Sin base, después de la fecha viene directo lo que pasa con la copia: no queda una línea de la apartada.
  it('sin base, a la fecha le sigue que se crea desde la copia', () => {
    expect(plain(formatLocalRestorePlanAsText(plan({ currentExists: false, savedAfter: 0 })))).toContain(
      '27/11/2026 12:00 · diaria Todavía no hay base: se crea desde la copia.',
    );
  });

  it.each([
    [{ savedAfter: 1 }, '1 comprobante se guardó después de la copia: queda solo en la apartada.'],
    [
      {
        backup: backupView('clientes-2026-11-26-120000.db', '2026-11-26T15:00:00.000Z'),
        database: { base: 'clientes' as const },
        savedAfter: 2,
      },
      '2 clientes o ítems se crearon, cambiaron o eliminaron después de la copia: quedan solo en la apartada.',
    ],
  ])('singular y plural: %s', (overrides, expected) => {
    expect(plain(formatLocalRestorePlanAsText(plan(overrides)))).toContain(expected);
  });
});

describe('el resultado de arcli datos restaurar (DATOS-1)', () => {
  it('de qué copia salió y dónde quedó la anterior, enmascarada', () => {
    const replaced = join(FOLDER, 'testing', 'comprobantes.reemplazada-2026-12-01-101500.db');
    const shown = plain(
      formatLocalRestoreAsText({ database: TESTING, replaced, restoredFrom: COPY_27.path, savedAfter: 3 }),
    );

    expect(shown).toContain('Restaurada desde comprobantes-2026-11-27-120000.db');
    expect(shown).toContain('La anterior quedó como comprobantes.reemplazada-2026-12-01-101500.db');
    expect(shown).not.toContain('ana-ficticia');
  });

  it('sin base anterior, no hay fila de la apartada', () => {
    expect(
      plain(formatLocalRestoreAsText({ database: { base: 'clientes' }, restoredFrom: COPY_27.path })),
    ).not.toContain('La anterior');
  });

  // Solo la base y la copia, y al pie que nada se borró.
  it('sin base anterior: la base, la copia y Nada se borró, sin otra fila', () => {
    expect(plain(formatLocalRestoreAsText({ database: { base: 'clientes' }, restoredFrom: COPY_27.path }))).toMatch(
      /^ ?COPIA RESTAURADA Base Clientes e ítems \(ambos entornos\) Restaurada desde comprobantes-2026-11-27-120000\.db [^\p{L}\d]* Nada se borró ?$/u,
    );
  });
});
