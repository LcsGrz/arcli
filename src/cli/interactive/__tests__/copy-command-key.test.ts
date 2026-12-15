import { describe, expect, it, vi } from 'vitest';

import { copyToClipboard } from '../../../services/clipboard/clipboard';
import { stripAnsi } from '../../../ui';
import { copyCommandKey } from '../copy-command-key';

vi.mock('../../../services/clipboard/clipboard', () => ({ copyToClipboard: vi.fn() }));

const copyMock = vi.mocked(copyToClipboard);

describe('copyCommandKey', () => {
  it('es la c, con "copiar el comando" en la ayuda, y copia el comando de ese momento', () => {
    let command = 'arcli fc -m 1000';
    const key = copyCommandKey(() => command);

    copyMock.mockReturnValue(true);
    command = 'arcli fc -m 2000';
    key.run();

    expect([key.key, key.action]).toEqual(['c', 'copiar el comando']);
    expect(copyMock).toHaveBeenCalledWith('arcli fc -m 2000');
  });

  it('dice "Comando copiado" solo si la herramienta del sistema lo copio', () => {
    const key = copyCommandKey(() => 'arcli fc');

    copyMock.mockReturnValueOnce(true).mockReturnValueOnce(false);

    expect(stripAnsi(key.run())).toBe('✓ Comando copiado.');
    expect(stripAnsi(key.run())).toBe('No se pudo copiar: seleccioná el comando de arriba y copialo a mano.');
  });
});
