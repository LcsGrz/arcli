import { afterEach, expect, it } from 'vitest';

import { setDebugOutput } from '../../../lib/debug/debug-log';
import { withDebugSoapRequest } from '../debug-request';

afterEach(() => setDebugOutput(undefined));

it('una respuesta que no se puede leer vuelve igual, y el pedido no sale como fallido', async () => {
  const lines: string[] = [];
  const answer = [
    {
      get FeDetResp(): never {
        throw new Error('no se lee');
      },
    },
  ];

  setDebugOutput((line) => lines.push(line));

  await expect(withDebugSoapRequest('wsfe.wsdl', 'FECAESolicitar', async () => answer)).resolves.toBe(answer);
  expect(lines.join()).not.toContain('resultado=error');
});
