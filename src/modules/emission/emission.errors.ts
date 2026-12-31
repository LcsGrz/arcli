import { AppError } from '../../lib/errors/app-error';
import { RETRY_SENDS_NO_EMAIL, retryCommand, shortId } from '../pending/pending-commands';

import { describeEmissionFailure, ReusedRequestIdError } from './emission-failure';

/** A, B y C: el numero es el proximo a autorizar, se conoce antes de emitir. */
interface WsfeUncertainTarget {
  readonly arcaType: number;
  readonly environment: 'produccion' | 'testing';
  readonly pointOfSale: number;
  readonly shortcut: string;
  /** El que se pidio en la solicitud. */
  readonly voucherNumber: number;
  /** Se pidió mandarlo por email: la cola no lo guarda. */
  readonly withEmail?: boolean;
}

/**
 * La E: el numero ya esta fijado en la solicitud y ARCA no autoriza dos comprobantes con el mismo tipo, punto de venta
 * y numero, asi que reintentar con los mismos numeros no puede duplicarla.
 */
interface WsfexUncertainTarget {
  readonly arcaType: number;
  readonly environment: 'produccion' | 'testing';
  readonly pointOfSale: number;
  readonly requestId: number;
  /** `fe`, `nde` o `nce`. */
  readonly shortcut: string;
  readonly voucherNumber: number;
  /** Se pidió mandarlo por email: la cola no lo guarda. */
  readonly withEmail?: boolean;
}

/** Lo que se le mando a ARCA para emitir: alcanza para verificarlo. */
export type SentVoucher = WsfeUncertainTarget | WsfexUncertainTarget;

/** Las claves de `detalles` del `--json`, que son contrato. `idSolicitud`, solo en la E. */
type EmissionUncertainDetails = {
  readonly causa: string;
  readonly idSolicitud?: number;
  readonly numero: number;
  /** Con estos tres y el numero se concilia sin leer la `sugerencia`. */
  readonly entorno: 'produccion' | 'testing';
  readonly puntoVenta: number;
  readonly tipoArca: number;
  /** El id de su fila en la cola de pendientes, si se pudo guardar. */
  readonly pendiente?: string;
};

const VERIFY_COMPARISON =
  'Si figura, compará su receptor y su total con los que mandaste: si coinciden, ya está emitido y no hay que repetirlo; si son de otro, el tuyo no salió con ese número. Si dice que ese comprobante no existe en ARCA, podés reintentarlo. Con cualquier otro error todavía no se sabe: repetí la consulta, no la emisión.';

/** Lo que hay en el número, si no es seguro que sea el nuestro. `otro`: lo ocupa otro comprobante. */
export type SentFinding = 'dudoso' | 'otro';

/** Lo que se vio al consultar el numero, si no alcanza para darlo por emitido. */
function describeFinding(finding: SentFinding, number: number): string {
  return finding === 'otro'
    ? `Consultamos el número ${number} en ARCA y lo ocupa otro comprobante.`
    : `Consultamos el número ${number} en ARCA y lo que hay puede ser este comprobante, pero no lo pudimos confirmar: revisalo antes de emitirlo de nuevo.`;
}

const NOT_QUEUED_NOTE =
  'Además, no se pudo guardar entre los comprobantes pendientes de esta computadora: anotá su número.';

/**
 * Como seguir con uno que quedo en la cola: su id, y no volver a cargarlo. El mismo reintento resuelve la E que choco con
 * un `Id` usado: consulta su numero y, si no esta, va con otro `Id`. Uno `dudoso` no se vuelve a consultar: lo decide la
 * persona. `subject`, en un lote.
 */
export function suggestQueued(
  {
    environment,
    finding,
    pendingId,
  }: Pick<WsfeUncertainTarget, 'environment'> & {
    readonly finding?: SentFinding;
    readonly pendingId: string;
  },
  subject?: string,
): string {
  const command = retryCommand(environment, shortId({ id: pendingId }));
  const next =
    finding === 'dudoso'
      ? `Con ${command} ves el que tiene ARCA, para compararlo con el tuyo, y cómo seguir.`
      : `Con ${command} lo buscamos en ARCA y, si no está emitido, te preguntamos antes de emitirlo (con \`--json\` o sin terminal, solo se emite si sumás \`--emitir\`).`;

  return `${subject ? `${subject} quedó` : 'Quedó'} entre los pendientes de esta computadora: no lo vuelvas a cargar. ${next}`;
}

/** En la E: como verificar y con que reintentar. Con el `Id` que ya uso otro, ARCA contestaria siempre lo mismo. */
function suggestExport(
  { environment, pointOfSale, requestId, voucherNumber }: WsfexUncertainTarget,
  cause: unknown,
  verifyCommand: string,
): string {
  const target = `--pv ${pointOfSale} --${environment}`;

  return cause instanceof ReusedRequestIdError
    ? `Ese ID de solicitud ya lo usó otro envío. Verificá el número con \`${verifyCommand}\`: si figura y es el tuyo, ya está emitido. Si no existe, reintentá con el mismo número y sin \`--id-solicitud\` (\`--numero ${voucherNumber} ${target}\`). Si es de otro, reintentá sin ninguno de los dos.`
    : `Puede haberse emitido igual. Verificalo con \`${verifyCommand}\`: si figura, ya está emitido. Si reintentás, usá el mismo número y la misma solicitud (\`--numero ${voucherNumber} --id-solicitud ${requestId} ${target}\`): si ya se había emitido, ARCA no lo autoriza dos veces.`;
}

/**
 * Fallo la llamada que emite en ARCA (red, timeout, ARCA) o no se pudo leer su respuesta. No se sabe si el comprobante
 * quedo autorizado: pudo emitirse y perderse la respuesta. Reintentar sin verificar puede duplicarlo.
 */
export class EmissionUncertainError extends AppError {
  declare public readonly details: EmissionUncertainDetails;

  /**
   * Con que verificarlo si no quedo en la cola: `consultar` con su numero. `ultimos` no alcanza: si despues se emitieron
   * mas que las filas de la lista, el numero no aparece, parece no emitido y se duplica. Lleva el entorno: sin el se
   * consulta el de la config, y si se emitio con `--produccion` y la config dice testing, "no existe" y tambien se
   * duplica.
   */
  public readonly verifyCommand: string;

  /**
   * Como leer lo que contesta. En A, B y C el numero no queda reservado: otro programa pudo emitir a la vez en el mismo
   * punto de venta y quedarse con el, asi que verlo no alcanza. Solo "no existe" (`VOUCHER_NOT_FOUND`) dice que no se
   * emitio. La E no lo lleva: la protegen su numero y su solicitud.
   */
  public readonly verifyComparison?: string;

  /** Lo que se vio en su numero, si no alcanza para darlo por emitido. */
  public readonly finding?: SentFinding;

  /** Lo que el reintento desde la cola no hace, si se había pedido. */
  public readonly retryNote?: string;

  /** Lo que se vio al consultar el numero, si alcanza para decir algo. Tambien va en el mensaje. */
  public readonly findingText?: string;

  public constructor(
    options: {
      readonly cause: unknown;
      readonly finding?: SentFinding;
      /** El id de su fila en la cola de pendientes; `false` si no se pudo guardar. */
      readonly pendingId?: false | string;
    } & SentVoucher,
  ) {
    const failure = describeEmissionFailure(options.cause);
    const reason = failure.message;
    const verifyCommand = `arcli consultar ${options.shortcut} ${options.voucherNumber} --pv ${options.pointOfSale} --${options.environment}`;
    const verifyComparison = 'requestId' in options ? undefined : VERIFY_COMPARISON;

    const message = `No se pudo confirmar la emisión: ${reason}`;
    const { finding, pendingId } = options;
    const retryNote = pendingId && options.withEmail ? RETRY_SENDS_NO_EMAIL : undefined;
    const findingText = finding && describeFinding(finding, options.voucherNumber);

    super(findingText ? `${message.replace(/\.$/, '')}. ${findingText}` : message, {
      code: 'EMISSION_UNCERTAIN',
      details: {
        causa: reason,
        ...('requestId' in options ? { idSolicitud: options.requestId } : {}),
        numero: options.voucherNumber,
        entorno: options.environment,
        puntoVenta: options.pointOfSale,
        tipoArca: options.arcaType,
        ...(pendingId ? { pendiente: pendingId } : {}),
      } satisfies EmissionUncertainDetails,
      screenNote: pendingId === false ? NOT_QUEUED_NOTE : undefined,
      suggestion: pendingId
        ? `Puede haberse emitido igual. ${[suggestQueued({ environment: options.environment, finding, pendingId }), retryNote].filter(Boolean).join(' ')}`
        : 'requestId' in options
          ? suggestExport(options, options.cause, verifyCommand)
          : `Puede haberse emitido igual. Antes de reintentar, verificá con \`${verifyCommand}\`. ${verifyComparison}`,
    });
    this.name = 'EmissionUncertainError';
    this.cause = failure;
    this.finding = finding;
    this.findingText = findingText;
    this.retryNote = retryNote;
    this.verifyCommand = verifyCommand;
    this.verifyComparison = verifyComparison;
  }
}
