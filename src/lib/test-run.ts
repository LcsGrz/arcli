import { fieldsOf } from './objects/fields-of';

/**
 * Si corre adentro de un test, también sin el setup que lo aísla. `import.meta.env` lo ponen vitest y `bun test`; en el
 * ARCLI compilado, con Node, no existe.
 */
export const isTestRun = (): boolean => fieldsOf(fieldsOf(import.meta).env).MODE === 'test';
