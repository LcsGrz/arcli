import { ArcaAccess } from '../../arca/access/access.js';
import { readCredential } from '../../arca/access/credential.js';
import { createServices, readCuit } from '../../arca/services/create-services.js';
import { type ArcaServices, DEFINITIONS } from '../../arca/services/index.js';
import { ArcaError } from '../../arca/transport/errors.js';
import type { OpcionesArca } from '../client.js';

export interface DiagnosticoCertificado {
  /** Por qué no sirve, o qué parte no se puede leer: el certificado o la clave. */
  readonly error?: ArcaError;
  readonly estado: 'clave de otro certificado' | 'no se puede leer' | 'vencido' | 'vigente';
  /** Hasta cuándo sirve, ISO 8601. Falta si no se puede leer. */
  readonly vence?: string;
}

export interface DiagnosticoServicio {
  /**
   * Si el certificado puede usarlo por ese CUIT. `sin revisar` si no se llegó a saber: el certificado no sirve, no se pudo entrar o
   * otro programa tiene el ticket. `error` dice por qué.
   */
  readonly autorizado: 'no' | 'sí' | 'sin revisar';
  /** Por qué no está autorizado o no se pudo revisar. */
  readonly error?: ArcaError;
  /** Si ARCA contesta en ese servicio, sin mirar el certificado. */
  readonly funciona: boolean;
  readonly servicio: ServicioDiagnosticable;
}

export type ServicioDiagnosticable = Exclude<keyof ArcaServices, 'wsaa'>;

export interface Diagnostico {
  readonly certificado: DiagnosticoCertificado;
  readonly servicios: readonly DiagnosticoServicio[];
}

function checkCertificate({ certificado, clave }: Pick<OpcionesArca, 'certificado' | 'clave'>): DiagnosticoCertificado {
  try {
    const vence = new Date(readCredential(certificado, clave).certificate.validTo);

    return vence.getTime() < Date.now()
      ? {
          error: new ArcaError('CERTIFICADO_VENCIDO', 'El certificado de ARCA venció: hay que sacar uno nuevo.', {
            enviado: false,
          }),
          estado: 'vencido',
          vence: vence.toISOString(),
        }
      : { estado: 'vigente', vence: vence.toISOString() };
  } catch (error) {
    if (!(error instanceof ArcaError)) throw error;

    return { error, estado: error.codigo === 'CLAVE_NO_COINCIDE' ? 'clave de otro certificado' : 'no se puede leer' };
  }
}

/** Cada servicio contesta su estado con `OK` en cada parte: aplicación, base de datos y autenticación. */
async function works(services: ArcaServices, servicio: ServicioDiagnosticable): Promise<boolean> {
  const operation = Object.keys(DEFINITIONS[servicio].operations).find((name) => /dummy$/i.test(name));
  // eslint-disable-next-line @typescript-eslint/no-unsafe-type-assertion -- la consulta de estado no lleva pedido en ninguno
  const status = (services[servicio] as unknown as Readonly<Record<string, () => Promise<object>>>)[operation ?? ''];

  if (!status) {
    return false;
  }

  try {
    const states = JSON.stringify(await status()).match(/:"[^"]*"/g) ?? [];

    return states.length > 0 && states.every((state) => /^:"ok"$/i.test(state));
  } catch (error) {
    if (!(error instanceof ArcaError)) throw error;

    return false;
  }
}

/**
 * Los CUIT que autorizaron al certificado, que ARCA pone adentro del ticket. `undefined` si no se entiende: el formato
 * no está en el manual.
 */
function delegatedCuits(token: string): readonly string[] | undefined {
  const cuits = [
    ...Buffer.from(token, 'base64')
      .toString('utf8')
      .matchAll(/<relation [^>]*key="(\d{11})"/g),
  ].map(([, cuit = '']) => cuit);

  return cuits.length > 0 ? cuits : undefined;
}

async function authorization(
  access: ArcaAccess | undefined,
  servicio: string,
  cuit: string,
  problem: ArcaError | undefined,
): Promise<Pick<DiagnosticoServicio, 'autorizado' | 'error'>> {
  if (!access) {
    return { autorizado: 'sin revisar', ...(problem ? { error: problem } : {}) };
  }

  try {
    const { token } = await access.ticket(servicio);

    return (delegatedCuits(token)?.includes(cuit) ?? true)
      ? { autorizado: 'sí' }
      : {
          autorizado: 'no',
          error: new ArcaError(
            'CUIT_NO_AUTORIZADO',
            'Ese CUIT no autorizó al certificado a usar este servicio en su nombre: se hace en ARCA.',
            { enviado: false },
          ),
        };
  } catch (error) {
    if (!(error instanceof ArcaError)) throw error;

    return { autorizado: error.codigo === 'SERVICIO_NO_AUTORIZADO' ? 'no' : 'sin revisar', error };
  }
}

/**
 * Qué falta para facturar: si el certificado sirve, qué servicios puede usar y cuáles contestan. Para saber si uno está
 * autorizado entra a ese servicio: conviene pasar los mismos `tickets` que usa el programa, porque ARCA no da otro hasta
 * que vence. No emite ni cambia nada.
 */
export async function diagnosticar(
  opciones: OpcionesArca,
  servicios: readonly ServicioDiagnosticable[],
): Promise<Diagnostico> {
  const { agente, alPedir, direcciones, entorno } = opciones;
  const cuit = readCuit(opciones.cuit);
  const certificado = checkCertificate(opciones);
  const access = certificado.estado === 'vigente' ? new ArcaAccess(opciones) : undefined;
  const services = createServices({
    ...(agente ? { agente } : {}),
    ...(alPedir ? { alPedir } : {}),
    ...(direcciones ? { direcciones } : {}),
    entorno,
  });

  return {
    certificado,
    servicios: await Promise.all(
      servicios.map(async (servicio) => {
        const [permission, funciona] = await Promise.all([
          authorization(access, servicio, cuit, certificado.error),
          works(services, servicio),
        ]);

        return { ...permission, funciona, servicio };
      }),
    ),
  };
}
