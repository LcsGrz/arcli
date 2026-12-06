import { AppError } from '../../lib/errors/app-error';
import { errorText } from '../../lib/files/file-error';
import { formatCuit } from '../../lib/identity/format-cuit';
import { lowerFirst } from '../../lib/text/title-case';
import type { Clock } from '../../lib/time/clock';
import { documentTypeCode, ivaConditionCode } from '../billing/arca-codes';
import type { ArcliEnvironment } from '../config/config.schemas';
import { type PadronGateway, type Taxpayer, taxpayerNotFoundError } from '../padron/padron';

import type { ClientData } from './client-store';

/**
 * Completar un cliente desde el padrón de ARCA (CLIENTES-1 PR 2, `ws_sr_constancia_inscripcion`): razón social,
 * condición de IVA y domicilio fiscal, solo para un CUIT. Al agregar, lo escrito gana y una consulta que falla queda
 * en un aviso; `editar --padron` pisa lo guardado y, si falla, corta sin cambiar nada.
 */

export interface ClientPadronOptions {
  readonly clock: Clock;
  /**
   * Si se consulta al agregar: `consultarPadron` de la config y sin `--sin-padron`. `editar --padron` consulta aunque
   * la config lo tenga apagado: lo pidió quien usa el CLI.
   */
  readonly enabled: boolean;
  /** En testing no se consulta: la base de clientes es la misma para los dos entornos y su padrón es de prueba. */
  readonly environment: ArcliEnvironment;
  /** Se arma recién al consultar: sin certificado falla ahí, y al agregar queda en un aviso. */
  readonly gateway: () => PadronGateway | Promise<PadronGateway>;
}

/** Lo que trae el padrón, en los campos del cliente, y cuándo se consultó (ISO UTC). */
type PadronFields = Pick<ClientData, 'condicionIva' | 'domicilio' | 'nombre' | 'padronConsultadoEl'>;

const TESTING_WARNING =
  'En testing no se consulta el padrón: sus datos son de prueba y los clientes son los mismos en los dos entornos. Se guardó con lo escrito.';

const SAVED_AS_WRITTEN = 'se guardó con lo escrito';

/** El CUIT del cliente para el padrón, o `undefined` si no tiene (DNI, CUIL o del exterior). */
export function padronCuitOf(data: Pick<ClientData, 'numeroDocumento' | 'tipoDocumento'>): string | undefined {
  return data.tipoDocumento === documentTypeCode('cuit') ? data.numeroDocumento : undefined;
}

function fieldsOf(taxpayer: Taxpayer, now: Date): PadronFields {
  return defined({
    condicionIva: taxpayer.ivaCondition ? ivaConditionCode(taxpayer.ivaCondition) : undefined,
    domicilio: taxpayer.address ?? undefined,
    nombre: taxpayer.name ?? undefined,
    padronConsultadoEl: now.toISOString(),
  });
}

function defined<T extends object>(value: T): T {
  return Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;
}

/**
 * Por qué no se pudo consultar (la primera oración del error, en minúscula salvo una sigla como `ARCA`, y sin el
 * punto) y lo demás que dice, que suele ser qué hacer (`Configurala con …`).
 */
function failureParts(error: unknown): { readonly reason: string; readonly rest?: string } {
  const text = errorText(error).trim();
  const split = /\.\s+(?=[A-ZÁÉÍÓÚÑ¿`])/.exec(text);
  const first = (split ? text.slice(0, split.index) : text).replace(/\.$/, '');
  const reason = lowerFirst(first);

  return split ? { reason, rest: text.slice(split.index + split[0].length) } : { reason };
}

/** El certificado no tiene el servicio del padrón: cómo dejar de consultarlo, como al facturar. */
function failureHint(error: unknown): string {
  return error instanceof AppError && error.code === 'PADRON_SERVICE_NOT_AUTHORIZED'
    ? ' Para no consultarlo: `--sin-padron`, o `arcli config establecer consultarPadron false`.'
    : '';
}

/**
 * El aviso de un padrón que falló al agregar: qué pasó (la primera oración del error, en minúscula), que se guardó con
 * lo escrito y qué hacer (el resto del error, su sugerencia y cómo completarlo después con `editar --padron`). Antes
 * iba el error entero entre paréntesis (revisión de la galería de la 2.7).
 */
function lookupFailedWarning(error: unknown, data: ClientData, cuit: string): string {
  const { reason, rest } = failureParts(error);
  const suggestion = error instanceof AppError && error.suggestion ? ` ${error.suggestion}` : '';
  const hint = failureHint(error);
  const later = hint
    ? hint
    : ` Después, completalo con \`arcli clientes editar ${data.alias ?? formatCuit(cuit)} --padron\`.`;

  return `No se pudo consultar el padrón de ARCA: ${reason}. Se guardó con lo escrito.${rest ? ` ${rest}` : ''}${suggestion}${later}`;
}

async function lookup(options: Pick<ClientPadronOptions, 'gateway'>, cuit: string): Promise<Taxpayer | null> {
  const gateway = await options.gateway();

  return gateway.getTaxpayer(Number(cuit));
}

/**
 * Al agregar: completa lo que falta (razón social, condición de IVA, domicilio) con el padrón y anota cuándo se
 * consultó; lo escrito gana. Solo con CUIT y `enabled`. En testing no consulta y avisa; si el padrón falla o no tiene
 * el CUIT, devuelve los datos como estaban y un aviso.
 */
export async function completeClientFromPadron(
  data: ClientData,
  options: ClientPadronOptions,
): Promise<{ readonly data: ClientData; readonly warnings: readonly string[] }> {
  const cuit = padronCuitOf(data);

  if (!options.enabled || cuit === undefined) {
    return { data, warnings: [] };
  }

  if (options.environment === 'testing') {
    return { data, warnings: [TESTING_WARNING] };
  }

  let taxpayer: Taxpayer | null;

  try {
    taxpayer = await lookup(options, cuit);
  } catch (error) {
    return { data, warnings: [lookupFailedWarning(error, data, cuit)] };
  }

  if (!taxpayer) {
    return {
      data,
      warnings: [`El CUIT ${formatCuit(cuit)} no figura en el padrón de ARCA: ${SAVED_AS_WRITTEN}.`],
    };
  }

  return { data: { ...fieldsOf(taxpayer, options.clock.now()), ...data }, warnings: [] };
}

/**
 * `editar --padron`: lo que trae el padrón para ese CUIT, para pisar lo guardado (lo que el padrón no informa no se
 * vacía). En testing no consulta: devuelve nada y un aviso. Si el padrón falla o no tiene el CUIT, corta: no se cambia
 * nada.
 */
export async function padronChangesFor(
  cuit: string,
  options: Pick<ClientPadronOptions, 'clock' | 'environment' | 'gateway'>,
): Promise<{ readonly changes: PadronFields; readonly warnings: readonly string[] }> {
  if (options.environment === 'testing') {
    return {
      changes: {},
      warnings: [
        'En testing no se consulta el padrón: sus datos son de prueba y los clientes son los mismos en los dos entornos.',
      ],
    };
  }

  let taxpayer: Taxpayer | null;

  try {
    taxpayer = await lookup(options, cuit);
  } catch (error) {
    const { reason, rest } = failureParts(error);
    const suggestion = [rest, error instanceof AppError ? error.suggestion : undefined].filter(Boolean).join(' ');

    throw new AppError(`No se pudo consultar el padrón de ARCA: ${reason}. No se cambió el cliente.`, {
      cause: error,
      code: error instanceof AppError ? error.code : 'UNEXPECTED_ERROR',
      details: error instanceof AppError ? error.details : undefined,
      suggestion: suggestion || 'Probá de nuevo en un rato.',
    });
  }

  if (!taxpayer) {
    throw taxpayerNotFoundError(Number(cuit), options.environment);
  }

  return { changes: fieldsOf(taxpayer, options.clock.now()), warnings: [] };
}
