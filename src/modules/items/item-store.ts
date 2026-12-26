/**
 * El puerto de los ítems guardados en esta computadora (`arcli items`), en la misma base que los clientes
 * (`datos/<CUIT>/clientes.db`). El adaptador sobre SQLite está en src/services/data. Lo vacío no va (no `''`); lo que
 * agrega el store va en inglés, como en `ClientStore`.
 */

/** Un ítem para guardar. */
export interface ItemData {
  /** Normalizado al guardar: minúsculas y sin tildes. Único entre los vigentes. */
  readonly alias?: string;
  readonly codigo?: string;
  /** Se puede repetir entre ítems (el mismo producto en dos monedas). */
  readonly descripcion: string;
  /** El código de ARCA (`PES`, `DOL`). El precio es en esta moneda: no se convierte. */
  readonly moneda: string;
  /** El precio final, con IVA incluido, por `unidad`: de 0 en adelante, con hasta 2 decimales. */
  readonly precio: number;
  /** Una común por su singular (`COMMON_UNITS`) u otra como se escribió; `unidad` si no se dice. */
  readonly unidad: string;
}

/** Lo guardado: el id (UUID) y cuándo se creó, se cambió y se usó por última vez (ISO UTC). */
export interface StoredItem extends ItemData {
  readonly createdAt: string;
  readonly id: string;
  /** Sin usar todavía, no está. */
  readonly lastUsedAt?: string;
  readonly updatedAt: string;
}

/** Los cambios de un ítem: lo que no está no cambia y `null` lo vacía. */
export type ItemChanges = { readonly [K in keyof ItemData]?: ItemData[K] | null };

interface ItemUpdate {
  /** Vacío, solo controla que el ítem siga como se vio: no lo escribe. */
  readonly changes: ItemChanges;
  /** El `updatedAt` del ítem que vio quien lo cambia. */
  readonly expectedUpdatedAt: string;
  readonly id: string;
}

/**
 * Los errores del núcleo son `AppError`: `ITEM_NOT_FOUND`, `ITEM_ALREADY_EXISTS` (el alias) e `ITEM_CHANGED`; un dato
 * inválido, `INPUT_VALIDATION_ERROR`. Los de la base son `LocalDataError`. Leer sin base no crea nada.
 */
export interface ItemStore {
  create(data: ItemData): Promise<StoredItem>;
  /** Los vigentes: primero los usados, del último uso al más viejo; después el resto, por descripción. */
  list(): Promise<readonly StoredItem[]>;
  /** Marca `borrado_el` y vacía sus datos. Uno que no está: `ITEM_NOT_FOUND`. */
  remove(id: string): Promise<void>;
  /** Anota el último uso de uno o varios, en una sola escritura. El que ya no está se saltea: no hay qué anotarle. */
  touch(ids: readonly string[]): Promise<void>;
  /**
   * Uno o varios, todos o ninguno: si uno no está (`ITEM_NOT_FOUND`), lo cambió otro ARCLI (`ITEM_CHANGED`) o queda
   * inválido, no se guarda nada.
   */
  update(updates: readonly ItemUpdate[]): Promise<readonly StoredItem[]>;
}
