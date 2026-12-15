import { describe, expect, it } from 'vitest';

import { companyClient } from '../../clients/__tests__/client-store.fixtures';
import { habitualInputFields } from '../habitual-prefill';
import { savedClientChoice } from '../saved-client-choice';

/**
 * Lo que el asistente marca como del cliente guardado (`fromSavedClient`): lo mismo que marca `--cliente` pegado, así
 * el aviso de lo que solo va en el PDF no nombra lo que no escribió nadie.
 */

const NOW = '2026-12-07T15:00:00.000Z';
const LORO = savedClientChoice({ ...companyClient(), createdAt: NOW, id: 'cliente-1', updatedAt: NOW }, 'lista');
const FA = { letter: 'a' } as const;

describe('habitualInputFields: el nombre y el domicilio del receptor', () => {
  it('los del cliente, sin cambiar, son suyos', () => {
    expect(
      habitualInputFields(LORO, FA, {
        receiverAddress: 'Calle Falsa 123, CABA',
        receiverName: 'Distribuidora Ñandú SRL',
      }),
    ).toEqual({ fromSavedClient: ['receiverName', 'receiverAddress'] });
  });

  it('cambiados a mano, no', () => {
    expect(habitualInputFields(LORO, FA, { receiverAddress: 'Otra 1', receiverName: 'Otro SA' })).toEqual({});
  });
});
