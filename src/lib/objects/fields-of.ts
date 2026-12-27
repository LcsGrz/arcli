type Fields = Readonly<Record<string, unknown>>;

const isObject = (value: unknown): value is Fields => typeof value === 'object' && value !== null;

/** Los campos de algo que no se sabe qué es, para leerlo de a uno; si no es un objeto, ninguno. */
export const fieldsOf = (value: unknown): Fields => (isObject(value) ? value : {});
