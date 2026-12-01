/**
 * El puerto de los clientes guardados en esta computadora (CLIENTES-1, `datos/<CUIT>/clientes.db`). El adaptador sobre
 * SQLite está en src/services/data. Un cliente se identifica por su id (UUID) y, entre los vigentes, por su documento
 * o su alias, que no se repiten.
 *
 * Convención (la de `VoucherRecord`): cada dato es su columna en camelCase y lo vacío no va (no `''`); lo que agrega el
 * store al guardar va en inglés (`createdAt`, como `savedAt`).
 */

/** Un cliente para guardar. Necesita `nombre` o un documento; si tiene `cuitPais` o `idImpositivo`, tiene `pais`. */
export interface ClientData {
  /** Normalizado al guardar: minúsculas y sin tildes. No puede ser solo dígitos ni tener forma de UUID. */
  readonly alias?: string;
  /** El código de ARCA (`1` responsable inscripto, `6` monotributo). */
  readonly condicionIva?: number;
  /** La persona de contacto. */
  readonly contacto?: string;
  /** E: el CUIT del país, solo dígitos. */
  readonly cuitPais?: string;
  readonly domicilio?: string;
  /** En el orden en que se cargaron; uno repetido (sin distinguir mayúsculas) va una sola vez. */
  readonly emails?: readonly string[];
  /** Lo que no tiene columna, con espacio de nombres (`{ "arcli.padron": { … } }`). */
  readonly extras?: Readonly<Record<string, unknown>>;
  /** E: el ID impositivo del cliente del exterior. */
  readonly idImpositivo?: string;
  /** La razón social. Se guarda en NFC. */
  readonly nombre?: string;
  /** El nombre de fantasía, para reconocerlo y buscarlo. */
  readonly nombreFantasia?: string;
  readonly notas?: string;
  /** Solo dígitos. Único entre los vigentes. */
  readonly numeroDocumento?: string;
  /** ISO UTC. */
  readonly padronConsultadoEl?: string;
  /** E: el código de país de ARCA. */
  readonly pais?: number;
  readonly telefono?: string;
  /** El código de ARCA: 80 CUIT, 86 CUIL, 96 DNI. Va junto con `numeroDocumento`. */
  readonly tipoDocumento?: number;
  /** Los valores habituales, con las claves de `--cargar` por familia. */
  readonly valoresPorDefecto?: {
    readonly abc?: Readonly<Record<string, unknown>>;
    readonly e?: Readonly<Record<string, unknown>>;
  };
}

/** Lo guardado: el id (UUID) y cuándo se creó, se cambió y se usó por última vez (ISO UTC). */
export interface StoredClient extends ClientData {
  readonly createdAt: string;
  readonly id: string;
  /** Sin usar todavía, no está. */
  readonly lastUsedAt?: string;
  readonly updatedAt: string;
}

/** Los cambios de `update`: lo que no está no cambia y `null` lo vacía. */
export type ClientChanges = { readonly [K in keyof ClientData]?: ClientData[K] | null };

/**
 * Los errores del núcleo son `AppError`: `CLIENT_NOT_FOUND`, `CLIENT_ALREADY_EXISTS` (con `details.campo`, `documento`
 * o `alias`) y `CLIENT_CHANGED` (client-errors.ts); uno inválido, `INPUT_VALIDATION_ERROR`. Los de la base son
 * `LocalDataError` (src/modules/local-data/local-data-error.ts). Leer sin base no crea nada.
 */
export interface ClientStore {
  create(data: ClientData): Promise<StoredClient>;
  findByAlias(alias: string): Promise<StoredClient | undefined>;
  /** El número, sin guiones. Es único entre los vigentes, sea CUIT, CUIL o DNI. */
  findByDocument(numeroDocumento: string): Promise<StoredClient | undefined>;
  findById(id: string): Promise<StoredClient | undefined>;
  /**
   * Los vigentes que tienen cada palabra del texto (sin tildes ni mayúsculas) en la razón social, el nombre de
   * fantasía, el alias, el documento (también escrito con guiones o puntos) o un email; sin texto, todos. Primero los
   * usados, del último uso al más viejo; después los que nunca se usaron, por razón social, y los sin razón social al
   * final.
   */
  list(filter?: string): Promise<readonly StoredClient[]>;
  /** Marca `borrado_el` y vacía todos sus datos y contactos (queda el id). Uno que no está: `CLIENT_NOT_FOUND`. */
  remove(id: string): Promise<void>;
  /** Por id, alias o documento (con o sin guiones), según `parseClientRef`. Si no está: `CLIENT_NOT_FOUND`. */
  resolve(ref: string): Promise<StoredClient>;
  /** Anota el último uso con la hora del reloj; no cambia `updatedAt`. Uno que no está: `CLIENT_NOT_FOUND`. */
  touch(id: string): Promise<void>;
  /**
   * Si `expectedUpdatedAt` no es el `updatedAt` guardado (otro ARCLI lo cambió), `CLIENT_CHANGED` y no cambia nada.
   * Lo que queda tiene que cumplir las mismas reglas que al crear.
   */
  update(id: string, changes: ClientChanges, options: { readonly expectedUpdatedAt: string }): Promise<StoredClient>;
}
