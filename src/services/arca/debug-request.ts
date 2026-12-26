import { asArray } from '../../lib/arrays/as-array';
import type { DebugFields } from '../../lib/debug/debug-log';
import { withDebugRequest } from '../../lib/debug/debug-request';
import { fieldsOf } from '../../lib/objects/fields-of';

/** Dónde vienen los errores y observaciones en cada servicio, y cómo se llama ahí el código. */
const CODE_KEYS: Readonly<Record<string, string>> = {
  Err: 'Code',
  FEXErr: 'ErrCode',
  Obs: 'Code',
  codigoDescripcion: 'codigo',
};
/** Lo más adentro que ARCA los pone: resultado, detalle, comprobante, observaciones y la lista. */
const MAX_DEPTH = 6;
/** WSFEX lo manda siempre, también si está todo bien. */
const NO_ERROR = 0;

const RESULTS = ['A', 'O', 'P', 'R'] as const;

/** Lo único que se mira de una respuesta: los códigos de error y si aprobó. */
function readAnswer(answer: unknown): Pick<DebugFields, 'codigos' | 'respuesta'> {
  const codigos: number[] = [];
  let respuesta: DebugFields['respuesta'];

  function walk(node: unknown, depth: number): void {
    if (depth > MAX_DEPTH) {
      return;
    }

    for (const [key, value] of Object.entries(fieldsOf(node))) {
      const codeKey = Object.hasOwn(CODE_KEYS, key) ? CODE_KEYS[key] : undefined;

      if (codeKey) {
        const codes = asArray(value).map((item) => Number(fieldsOf(item)[codeKey]));

        codigos.push(...codes.filter((code) => code !== NO_ERROR));
      } else if (key === 'Resultado') {
        respuesta ??= RESULTS.find((result) => result === value);
      } else {
        walk(value, depth + 1);
      }
    }
  }

  walk(answer, 0);

  return { codigos, respuesta };
}

/** `wsfe-production.wsdl` → `wsfe`. */
const serviceOf = (wsdl: string): string => wsdl.replace(/(?:-production)?\.wsdl$/, '');

/** Un pedido SOAP, anotado con `--debug`. */
export const withDebugSoapRequest = <T>(wsdl: string, operacion: string, request: () => Promise<T>): Promise<T> =>
  // node-soap da el resultado y, después, el XML crudo.
  withDebugRequest({ operacion, servicio: serviceOf(wsdl) }, request, (answer) =>
    readAnswer(asArray(answer as unknown)[0]),
  );
