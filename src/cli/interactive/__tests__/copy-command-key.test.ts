import { describe, expect, it, vi } from 'vitest';

import { copyText } from '../../../services/clipboard/clipboard';
import { stripAnsi } from '../../../ui';
import { copyCommandKey } from '../copy-command-key';

vi.mock('../../../services/clipboard/clipboard', () => ({ copyText: vi.fn() }));

const copyMock = vi.mocked(copyText);

describe('copyCommandKey', () => {
  it('es la c, con "copiar el comando" en la ayuda, y copia el comando de ese momento', () => {
    let command = 'arcli fc -m 1000';
    const key = copyCommandKey(() => command);

    copyMock.mockReturnValue('copiado');
    command = 'arcli fc -m 2000';
    key.run();

    expect([key.key, key.action]).toEqual(['c', 'copiar el comando']);
    expect(copyMock).toHaveBeenCalledWith('arcli fc -m 2000');
  });

  it('dice "Copiado" solo si la herramienta del sistema lo copio', () => {
    const key = copyCommandKey(() => 'arcli fc');

    copyMock.mockReturnValueOnce('copiado').mockReturnValueOnce('enviado').mockReturnValueOnce('fallo');

    expect(stripAnsi(key.run())).toBe('✓ Copiado.');
    expect(stripAnsi(key.run())).toBe('Se lo pedimos a tu terminal: si al pegar no aparece, copialo de arriba.');
    expect(stripAnsi(key.run())).toBe('No se pudo copiar: seleccioná el comando de arriba y copialo a mano.');
  });
});
