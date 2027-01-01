import {
  addDaysToArcaDate,
  arcaDateToInstant,
  formatArcaDateAsArgentineDate,
  formatDateAsArcaDate,
} from '../../lib/dates/arca-date';
import { type ArcliConfig, type ArcliEnvironment, areMonotributoRemindersEnabled } from '../config/config.schemas';

import { isKnownMonotributista, savedOwnCategory } from './monotributo.service';
import type { MonotributoStore } from './monotributo.store';

/*
 * Los recordatorios de la cuota y de la recategorización, para Inicio del asistente y `arcli resumen`. Salen del
 * calendario: no se sabe si la cuota está paga ni si ya se hizo el trámite, así que solo dicen la fecha.
 */

/**
 * Las fechas de ARCA. La cuota: "El monotributo se paga hasta el día 20 de cada mes"
 * (https://www.arca.gob.ar/monotributo/ayuda/pagos.asp). La recategorización: "El trámite puede realizarse hasta el día 5
 * de febrero o de agosto, según corresponda" (https://www.arca.gob.ar/monotributo/ayuda/recategorizacion.asp). Desde
 * cuándo se avisa (`from`) lo elige ARCLI. Días como `mmdd`; los de la cuota, `dd`.
 */
const QUOTA = { due: '20', from: '15' } as const;
const RECATEGORIZATIONS = [
  { due: '0205', from: '0115' },
  { due: '0805', from: '0715' },
] as const;

export interface MonotributoDueDate {
  /** Fecha ARCA (yyyymmdd). */
  readonly date: string;
  readonly kind: 'cuota' | 'recategorizacion';
  /** Cae sábado o domingo: puede pasar al día hábil siguiente. Los feriados no se conocen. */
  readonly mayMove: boolean;
}

/** Los días que faltan hasta el lunes, si es sábado o domingo; si no, 0. */
function daysToMonday(arcaDate: string): number {
  const weekday = arcaDateToInstant(arcaDate).getUTCDay();

  return weekday === 6 ? 2 : weekday === 0 ? 1 : 0;
}

/**
 * Los vencimientos que se avisan hoy (el día en la Argentina), primero el que vence antes.
 *
 * @internal Exportado para los tests.
 */
export function monotributoDueDates(now: Date): readonly MonotributoDueDate[] {
  const today = formatDateAsArcaDate(now);
  const year = today.slice(0, 4);
  const month = today.slice(0, 6);
  const windows = [
    { date: `${month}${QUOTA.due}`, from: `${month}${QUOTA.from}`, kind: 'cuota' as const },
    ...RECATEGORIZATIONS.map(({ due, from }) => ({
      date: `${year}${due}`,
      from: `${year}${from}`,
      kind: 'recategorizacion' as const,
    })),
  ];

  return windows
    .map(({ date, from, kind }) => ({ date, extra: daysToMonday(date), from, kind }))
    .filter(({ date, extra, from }) => today >= from && today <= addDaysToArcaDate(date, extra))
    .map(({ date, extra, kind }) => ({ date, kind, mayMove: extra > 0 }))
    .sort((one, other) => one.date.localeCompare(other.date));
}

/** El aviso en palabras. Recuerda la fecha: no dice que se deba algo ni que después ya no se pueda. */
export function monotributoReminderText({ date, kind, mayMove }: MonotributoDueDate): string {
  const day = formatArcaDateAsArgentineDate(date).slice(0, 5);

  if (kind === 'cuota') {
    return `La cuota del monotributo vence el ${day}${mayMove ? ' y puede pasar al día hábil siguiente' : ''}.`;
  }

  return mayMove
    ? `Podés recategorizarte hasta el ${day}, que puede pasar al día hábil siguiente.`
    : `Hasta el ${day} podés recategorizarte.`;
}

export interface MonotributoHomeReminder {
  /** Dónde seguir, si hay lugar. */
  readonly hint?: string;
  readonly text: string;
}

/** El de Inicio, donde hay lugar para uno: el que vence antes. */
export function homeReminder([first]: readonly MonotributoDueDate[]): MonotributoHomeReminder | undefined {
  return (
    first && {
      ...(first.kind === 'recategorizacion' ? { hint: 'Mirá cuánto facturaste en Consultas.' } : {}),
      text: monotributoReminderText(first),
    }
  );
}

export interface MonotributoRemindersInput {
  readonly config: Partial<Pick<ArcliConfig, 'emisor' | 'monotributo'>>;
  readonly cuit: number;
  readonly environment: ArcliEnvironment;
  /** Lo que acaba de contestar ARCA, si se consultó por otra cosa: le gana a la config. */
  readonly isMonotributista?: boolean;
  readonly now: Date;
  /** Lo que guardaron `arcli monotributo` y `arcli resumen`. */
  readonly openCategories: () => Pick<MonotributoStore, 'readOwnCategory'>;
}

/**
 * Los vencimientos de hoy para ese CUIT, si consta que es monotributista; en testing o con `monotributo.avisos` en no,
 * ninguno. Nunca consulta ARCA, y lo que no se sabe o no se puede leer es silencio.
 */
export function findMonotributoReminders({
  config,
  cuit,
  environment,
  isMonotributista,
  now,
  openCategories,
}: MonotributoRemindersInput): readonly MonotributoDueDate[] {
  if (environment === 'testing' || !areMonotributoRemindersEnabled(config)) {
    return [];
  }

  const dueDates = monotributoDueDates(now);

  if (dueDates.length === 0) {
    return [];
  }

  try {
    const applies =
      isMonotributista ??
      isKnownMonotributista(
        config,
        savedOwnCategory({ cuit: String(cuit), environment, now, store: openCategories() }),
      );

    return applies ? dueDates : [];
  } catch {
    return [];
  }
}
