import type { BillingJsonInput } from '../billing/billing.json-input';
import type { VoucherRequest } from '../billing/voucher-request';
import type { ExportJsonInput } from '../export/export.json-input';
import type { ExportVoucherPayload } from '../export/export.types';

/**
 * El puerto de la cola de comprobantes pendientes: los que no se llegaron a mandar a ARCA y los que se mandaron y no se
 * sabe si salieron. No dice dónde se guardan: hoy es una base por CUIT y entorno (src/services/data), y un servidor lo
 * puede implementar de otra forma. Lo que le pase a ese guardado (una base dañada) lo avisa el adaptador, no el puerto.
 *
 * Qué cambio vale desde qué estado está en un solo lugar, pending-transitions.ts, y lo usan todas las implementaciones.
 * Un texto opcional vacío o con solo espacios no se guarda, y un error sin texto queda con uno genérico.
 * Nunca se guardan el token, la firma, certificados, claves, respuestas crudas ni objetos de error: ningún tipo los admite.
 */

/**
 * - `sin-enviar`: nunca se mandó, o ARCA mostró que su número es de otro. No tiene número.
 * - `enviando`: número y solicitud guardados; se está por mandar o se espera la respuesta. Pasado
 *   `SENDING_EXPIRES_MS` (lib/time/times.ts) se lee como `sin-confirmar`.
 * - `sin-confirmar`: se mandó (o se pudo haber mandado) y no se sabe.
 * - `a-revisar`: lo decide una persona (`dudoso` o `rechazado`).
 * - `programado`: sale el día de `contexto.programada.para` (`arcli programadas`). No está en la cola ni se puede tomar:
 *   ese día pasa a `sin-enviar` (`toca`), y sigue como cualquier otro.
 * - `emitido` y `descartado`: cerrados.
 */
export type PendingState =
  'a-revisar' | 'descartado' | 'emitido' | 'enviando' | 'programado' | 'sin-confirmar' | 'sin-enviar';

/**
 * Por qué está en `a-revisar` (`dudoso`, `rechazado`) o `descartado` (`rechazado`: ARCA lo rechazó en la primera emisión;
 * `cortado`: se cortó antes de mandarlo; `persona`).
 */
type PendingReason = 'cortado' | 'dudoso' | 'persona' | 'rechazado';

/** Dónde nació: en una emisión (`emision`, ya con número) o dejado pendiente sin mandarlo (`cola`). */
type PendingOrigin = 'cola' | 'emision';

/** Lo que se manda a ARCA, sin el `Auth`. */
export type PendingRequest = ExportVoucherPayload | VoucherRequest;

/** Un error, solo código y texto: el objeto puede traer la solicitud con el token. */
interface PendingError {
  readonly codigo?: string;
  readonly texto: string;
}

/** Lo que ARCA mostró en el número con que se mandó, si no es el nuestro o coincide a medias. */
export interface PendingFindingInput {
  readonly cae?: string;
  /** Los campos que no coinciden. */
  readonly diferencias?: readonly string[];
  /** `YYYY-MM-DD`. */
  readonly fecha?: string;
  readonly moneda?: string;
  readonly receptor?: string;
  readonly totalCentavos?: number;
}

/**
 * El hallazgo guardado, con el número que se consultó (el que se perdió, si era de otro) o, en uno que ya se repitió, el
 * de la otra venta.
 */
interface PendingFinding extends PendingFindingInput {
  /** En uno que ya se repitió: la otra se había cargado antes, y seguía abierta. */
  readonly anterior?: true;
  readonly numero: number;
  /** Los CAE que se le mostraron a la persona y dijo que son otra venta: no se le preguntan de nuevo. */
  readonly otras?: readonly string[];
}

/** Las fechas de un comprobante que se corren con el mes, `YYYY-MM-DD`. */
export interface ScheduledDates {
  readonly fecha: string;
  readonly servicioDesde?: string;
  readonly servicioHasta?: string;
  /** En la E, la fecha de pago. */
  readonly vencimientoPago?: string;
}

/** De uno que se repite todos los meses (`scheduled-series.ts`): cada mes es una fila. */
export interface ScheduledSeries {
  /** El mismo en todos los meses. */
  readonly id: string;
  /** Cuántos meses después del primero es este: 0 es el primero. */
  readonly mes: number;
  /** Las fechas del primero: las de cada mes se cuentan desde acá, y no desde las del anterior. */
  readonly primero: ScheduledDates;
  /** De qué mes de la serie son las fechas de `primero` que se cambiaron después (`editedSeries`). Las demás, del 0. */
  readonly contadas?: Readonly<Partial<Record<keyof ScheduledDates, number>>>;
}

/** A quién se manda uno programado cuando sale, ya controlado (`resolveVoucherEmail`). */
export interface ScheduledEmail {
  /** El propio, con variables; sin él, el de la config de ese día. */
  readonly asunto?: string;
  readonly para: readonly string[];
}

/** Lo que se aprobó al programarlo (`scheduled.ts`). */
export interface ScheduledData {
  /** Sale solo al emitirlo ese día (`sendScheduledEmails`), nunca al reintentarlo. */
  readonly email?: ScheduledEmail;
  /** De la solicitud que se mostró, sin lo que puede cambiar hasta ese día (`scheduledFingerprint`). */
  readonly huella: string;
  /** Qué día sale, `YYYY-MM-DD`. */
  readonly para: string;
  /** El id del ítem guardado de cada renglón que lleva su precio, que se vuelve a leer ese día; los demás, `null`. */
  readonly preciosDelDia?: ReadonlyArray<string | null>;
  /** Si se repite. */
  readonly serie?: ScheduledSeries;
  /** Con qué se reconoce una venta igual (`saleFingerprint`), para avisar al emitir o programar otra. */
  readonly venta: string;
}

/** Lo que ARCA no tiene y hace falta para guardar el comprobante emitido y mostrarlo. */
interface PendingContext {
  /** E: la fecha del asociado que dio ARCA (`YYYY-MM-DD`), que se imprime. La de la entrada, si se escribió, no se usa. */
  readonly asociadoFecha?: string;
  readonly clienteId?: string;
  readonly condicionVenta?: string;
  readonly descripcion?: string;
  /** E: el id del ítem guardado del que salió cada renglón, o `null`. Sin ninguno, no está. */
  readonly itemsGuardados?: ReadonlyArray<string | null>;
  /** E: el país como se muestra. */
  readonly paisNombre?: string;
  /** De uno que se programó: queda también después de ese día. */
  readonly programada?: ScheduledData;
  readonly receptorDomicilio?: string;
  readonly receptorNombre?: string;
}

/** Para listar. En uno con solicitud, la fecha, el total y la moneda salen de ella. */
interface PendingSummary {
  /** `YYYY-MM-DD`. */
  readonly fecha?: string;
  readonly moneda?: string;
  readonly receptor?: string;
  readonly totalCentavos?: number;
}

interface PendingData extends PendingSummary {
  /** El atajo del comprobante (`fc`). */
  readonly atajo?: string;
  readonly contexto?: PendingContext;
  readonly error?: PendingError;
  /** El mismo para los de un lote, y su lugar. */
  readonly lote?: { readonly id: string; readonly orden: number };
  readonly puntoVenta: number;
  /** El código de ARCA. */
  readonly tipo: number;
}

/** La entrada (con las claves de `--cargar`) y la solicitud de cada servicio. */
interface BillingContent {
  readonly entrada: BillingJsonInput;
  readonly servicio: 'wsfe';
  readonly solicitud: VoucherRequest;
}
interface ExportContent {
  readonly entrada: ExportJsonInput;
  readonly servicio: 'wsfex';
  readonly solicitud: ExportVoucherPayload;
}

/** Uno nuevo: en una emisión, con la solicitud que se está por mandar (queda `enviando`); en la cola o programado, sin ella. */
export type NewPending = PendingData &
  (
    | ((BillingContent | ExportContent) & { readonly origen: 'emision' })
    | ((Omit<BillingContent, 'solicitud'> | Omit<ExportContent, 'solicitud'>) & { readonly origen: 'cola' })
  );

/** El de una emisión, con su solicitud. */
export type SentPending = Extract<NewPending, { readonly origen: 'emision' }>;

/** El que se guarda sin solicitud: en la cola o programado. */
export type QueuedPending = Extract<NewPending, { readonly origen: 'cola' }>;

/** Uno guardado. Los momentos, en ISO UTC. */
export interface StoredPending extends PendingData {
  /** Solo el nuestro: el de otro va en `hallazgo`. */
  readonly cae?: string;
  readonly cerradoEl?: string;
  readonly creadoEl: string;
  /** Falta solo en uno vaciado. */
  readonly entrada?: BillingJsonInput | ExportJsonInput;
  /** Si pudo haber salido una solicitud antes del intento actual. */
  readonly enviadoAntes: boolean;
  /** Cuándo empezó el último intento; sin él, nunca se mandó. */
  readonly enviadoEl?: string;
  readonly estado: PendingState;
  readonly hallazgo?: PendingFinding;
  /** El hash de la solicitud sin su número. */
  readonly huella?: string;
  readonly id: string;
  /** E: el `Id` de la solicitud. */
  readonly idSolicitud?: number;
  /** Sube cada vez que se toma, y al editar uno programado: un cambio con un intento viejo no vale. */
  readonly intento: number;
  readonly motivo?: PendingReason;
  readonly numero?: number;
  readonly origen: PendingOrigin;
  readonly servicio: 'wsfe' | 'wsfex';
  readonly solicitud?: PendingRequest;
  /** Cuándo se vaciaron sus datos (`emptyClosed`); el CAE queda. */
  readonly vaciadoEl?: string;
  /** Cuándo se vio su número libre en ARCA, en el intento actual. */
  readonly verificadoEl?: string;
}

/** Un pendiente como se leyó: el cambio vale solo si sigue en ese intento, salvo el CAE que contestó ARCA. */
export type PendingRef = Pick<StoredPending, 'id' | 'intento'>;

/** Lo que pasó con un pendiente. A qué estado lleva cada hecho lo decide pending-transitions.ts. */
export type PendingEvent =
  /**
   * ARCA lo autorizó. Nunca vale en uno que jamás se mandó, y repetir el mismo CAE no cambia nada.
   * Si ese CAE ya es de otro pendiente, `cae-of-other-pending`.
   * - `respuesta`: lo contestó a nuestra solicitud. Vale desde cualquier intento y con el número que diga
   *   ARCA, también si la persona ya lo había descartado.
   * - `consulta`: se miró su número y lo que hay coincide. Vale solo en el intento con que se leyó, desde
   *   un estado abierto y con su número actual, y no si otro pendiente está mandando con el mismo número (`number-in-flight`).
   */
  | {
      readonly hecho: 'emitido';
      readonly cae: string;
      readonly fuente: 'consulta' | 'respuesta';
      readonly numero: number;
    }
  /**
   * ARCA lo rechazó. En la primera emisión se descarta; si es un reintento o venía de la cola queda `a-revisar`, y quien
   * llama tiene que haber visto antes que el número sigue libre (si no, el hecho es `emitido`, `numero-de-otro` o
   * `dudoso`).
   */
  | { readonly hecho: 'rechazado'; readonly error: PendingError }
  /**
   * Se cortó antes de mandarlo. Si ya se había mandado antes, vuelve a `sin-confirmar` con su número. Si no, queda
   * `sin-enviar`, o descartado si era la primera emisión.
   */
  | { readonly hecho: 'cortado' }
  /** Se mandó y no hubo respuesta que se entienda. */
  | { readonly hecho: 'sin-respuesta'; readonly error: PendingError }
  /**
   * Se consultó su número y ARCA no lo tiene: se puede volver a tomar. Vale en uno `sin-confirmar` y en uno `a-revisar`
   * por un rechazo, que sigue ahí hasta que se tome.
   */
  | { readonly hecho: 'numero-libre' }
  /**
   * Su número lo ocupa un comprobante que no es esta venta: pierde el número. Si es de otro pendiente, es `dudoso`. Vale
   * en uno `sin-confirmar`, `a-revisar` por un rechazo o `enviando` que no es la primera emisión; uno `dudoso` pierde el
   * número solo con `es-otra-venta`.
   */
  | { readonly hecho: 'numero-de-otro'; readonly hallazgo: PendingFindingInput }
  /** Lo que hay en su número coincide a medias, o es de otro pendiente (`cae-of-other-pending`): decide la persona. */
  | { readonly hecho: 'dudoso'; readonly hallazgo: PendingFindingInput }
  /**
   * Antes de reintentarlo se vio que una venta igual, cargada después o abierta cuando se cargó esta, ya se emitió: puede
   * ser esta misma, así que decide la persona (`dudoso`, con el número y el CAE de la otra en el hallazgo). Vale en uno que se podría mandar: `sin-enviar`,
   * o con su número visto libre.
   */
  | { readonly hecho: 'repetida'; readonly hallazgo: PendingFinding }
  /**
   * Llegó el día de uno `programado`: pasa a `sin-enviar`, con `fecha` y, si lleva precios del día, con la entrada y el
   * total de hoy. De dos ARCLI que lo sacan a la vez, a uno le da `not-allowed`.
   * Si se repite, en ese mismo cambio queda programado el del mes que viene.
   */
  | ({ readonly hecho: 'toca' } & Pick<StoredPending, 'entrada' | 'totalCentavos'> & { readonly fecha: string })
  /**
   * Uno programado no salió ese día, y por qué: queda `sin-enviar`, para que decida la persona. Si todavía estaba
   * `programado` y se repite, también queda programado el del mes que viene.
   */
  | { readonly hecho: 'no-salio'; readonly error: PendingError }
  /**
   * La persona cambió uno `programado` y aprobó `nuevo`: lo reemplaza entero, con el mismo id. Sube el intento, así lo que
   * otro ARCLI leyó antes (y estaba por mandar) ya no vale.
   */
  | { readonly hecho: 'editado'; readonly nuevo: QueuedPending }
  /** La persona dijo que lo dudoso es otra venta: pierde el número. */
  | { readonly hecho: 'es-otra-venta' }
  /**
   * La persona lo descartó. Uno sin confirmar, solo si antes se vio su número libre: si no, puede estar emitido. Haberlo
   * visto (`verificadoEl`) no vence, así que quien llama consulta el número en el momento, antes de descartar.
   *
   * Con `visto`, lo que se le mostró, vale solo si sigue igual (si no, `taken-by-other`): otro ARCLI puede haber visto que
   * está emitido sin subir el intento.
   */
  | { readonly hecho: 'descartado'; readonly visto?: SeenPending };

/** Lo que decide si se puede descartar, como se le mostró a la persona. */
export type SeenPending = Pick<StoredPending, 'estado' | 'hallazgo' | 'motivo'>;

/**
 * - `done`: cambió; `pending` es como quedó.
 * - `taken-by-other`: ya no está en el intento que se leyó (otro ARCLI lo tomó) o, al descartarlo, como se mostró. No
 *   cambió nada y no hay que mandarlo.
 * - `not-allowed`: ese cambio no vale desde su estado. No cambió nada.
 * - `cae-of-other-pending`: ese CAE ya es de otro pendiente. No cambió nada. El otro puede ser una venta igual o esta misma,
 *   que la persona volvió a cargar después del corte, así que decide ella: venga de `respuesta` o de `consulta`, quien
 *   llama registra `dudoso`, con el CAE en el hallazgo, y después es `es-otra-venta` o `descartado`. Nunca `numero-de-otro`:
 *   quedaría como una venta sin mandar y se podría facturar dos veces. Se registra con el mismo `ref` con que se mandó o se
 *   consultó, sin volver a leerlo, y si todavía está `enviando`, antes va `sin-respuesta`. Si da `taken-by-other` (ya se
 *   retomó) o `not-allowed` (ya se cerró, ya estaba `dudoso` o ya soltó el número), no hay nada más que hacer.
 * - `number-in-flight`: otro pendiente está mandando con el mismo número y el comprobante puede ser suyo. No cambió nada;
 *   hay que esperar y volver a mirar. Quien ya terminó de mandar este registra `sin-respuesta` antes de esperar: si sigue
 *   `enviando`, dos reintentos con el mismo número se frenan entre sí hasta que venza uno.
 * - `issued-with-other-cae`: ya estaba emitido con otro CAE. No cambió nada. Por `respuesta`, ARCA autorizó dos
 *   comprobantes y hay que avisarlo; por `consulta`, hay que volver a leer el pendiente.
 * - `not-found`: no está.
 */
export type PendingOutcome =
  | {
      readonly kind:
        | 'cae-of-other-pending'
        | 'done'
        | 'issued-with-other-cae'
        | 'not-allowed'
        | 'number-in-flight'
        | 'taken-by-other';
      readonly pending: StoredPending;
    }
  | { readonly kind: 'not-found' };

/** Con qué se buscan las ventas iguales: es solo un filtro, y si dos lo son lo dice `isEqualSale` (pending-request.ts). */
export interface SaleKey {
  readonly moneda: string;
  readonly puntoVenta: number;
  /** El código de ARCA. */
  readonly tipo: number;
  readonly totalCentavos: number;
}

/** Cuando una operación vuelve, lo que cambió ya está guardado aunque el proceso muera enseguida. */
export interface PendingStore {
  create(pending: NewPending): Promise<StoredPending>;
  /**
   * Lo toma para mandar esa solicitud, que queda guardada: si varios lo toman a la vez, uno solo recibe `done`. Uno
   * `sin-confirmar`, o `a-revisar` por un rechazo, se toma solo si se vio su número libre en ese intento y para mandar la
   * misma venta: el mismo número, receptor, total y moneda. La fecha y lo que depende de ella pueden cambiar, y también el
   * `Id` de la E, si otra ya usó el suyo: del duplicado protege el número.
   */
  take(ref: PendingRef, solicitud: PendingRequest): Promise<PendingOutcome>;
  record(ref: PendingRef, event: PendingEvent): Promise<PendingOutcome>;
  /** Lo que contestaría `record` en este momento, sin cambiar nada: después puede contestar otra cosa. */
  check(ref: PendingRef, event: PendingEvent): Promise<PendingOutcome['kind']>;
  find(id: string): Promise<StoredPending | undefined>;
  /** Todos los que tienen un id que empieza con `start`, también los cerrados. */
  findByStart(start: string): Promise<readonly StoredPending[]>;
  /** Los que se ven en la cola: `sin-enviar`, `sin-confirmar` y `a-revisar`, del más viejo al más nuevo. */
  list(): Promise<readonly StoredPending[]>;
  /** Los que se programaron y no están cerrados, también los que ya pasaron a la cola, por el día en que salen. */
  listScheduled(): Promise<readonly StoredPending[]>;
  /**
   * Los que tienen alguna de esas claves, en cualquier estado (también `enviando` y los cerrados, sin los vaciados), del
   * más viejo al más nuevo.
   */
  findAlike(keys: readonly SaleKey[]): Promise<readonly StoredPending[]>;
  /**
   * Vacía los datos de los cerrados hace 30 días o más (queda qué comprobante era, su CAE, su estado y
   * sus momentos), salvo que haya uno abierto con el mismo tipo, punto de venta y número, o uno abierto que puede ser la
   * misma venta (`SaleKey`): sin los datos del emitido, ese saldría otra vez. Devuelve cuántos vació.
   */
  emptyClosed(): Promise<number>;
}
