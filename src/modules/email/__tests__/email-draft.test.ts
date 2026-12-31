import { describe, expect, it, vi } from 'vitest';

import { type EmailDrafter, openVoucherDraft } from '../email-draft';

/* Qué se dice cuando el borrador se corta: antes de empezar no se abrió nada; después, no se sabe. */

vi.mock('../email-delivery', () => ({ voucherEmailContent: () => ({ html: '', subject: 'Asunto', text: 'Texto' }) }));

const PDF = '/tmp/factura.pdf';

const open = (drafter: EmailDrafter, signal: AbortSignal) =>
  openVoucherDraft({
    config: {},
    drafter,
    item: { result: { email: { sent: false, to: ['ana@ejemplo.com'] }, pdf: { path: PDF } } },
    signal,
  } as unknown as Parameters<typeof openVoucherDraft>[0]);

const aborted: EmailDrafter = {
  open: async (_draft, signal) => {
    signal?.throwIfAborted();

    return { attached: true };
  },
};

describe('cortado', () => {
  it('antes de empezar: dice que se cortó antes de abrirlo y dónde está el PDF', async () => {
    await expect(open(aborted, AbortSignal.abort())).rejects.toMatchObject({
      message: 'Se cortó antes de abrir el borrador.',
      suggestion: `Escribí el email desde tu correo y adjuntá el PDF, que está en ${PDF}`,
    });
  });

  it('con el programa ya en marcha: no afirma que no se abrió', async () => {
    const controller = new AbortController();
    const drafter: EmailDrafter = {
      open: async () => {
        controller.abort();
        throw new Error('abortado');
      },
    };

    await expect(open(drafter, controller.signal)).rejects.toMatchObject({
      message: 'Se cortó mientras se abría el borrador: fijate si quedó abierto en tu correo.',
      suggestion: `Si no quedó abierto, escribí el email desde tu correo y adjuntá el PDF, que está en ${PDF}`,
    });
  });
});
