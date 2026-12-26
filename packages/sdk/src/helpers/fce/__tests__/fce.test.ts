import { expect, it, vi } from 'vitest';

import { ArcaError } from '../../../arca/transport/errors.js';
import { type RespuestasSimuladas, simularArca } from '../../../testing/index.js';
import type { ComprobanteFce } from '../types.js';

type Answers = NonNullable<RespuestasSimuladas['wsfecred']>;

const factura = { cuitEmisor: '20-40950976-3', numero: 1, puntoVenta: 3, tipo: 201 };
/** Como la contestó ARCA testing, con los datos que se usan. */
const row = {
  codAutorizacion: 86_461_071_205_136,
  codCtaCte: 465_936,
  codMoneda: 'PES',
  codTipoCmp: 201,
  cotizacionMoneda: 1,
  cuitEmisor: 20_409_509_763,
  cuitReceptor: 30_546_689_979,
  estado: { estado: 'Aceptado', fechaHoraEstado: '2026-12-11T01:02:45' },
  fechaEmision: '2026-11-17',
  fechaVenAcep: '2026-12-10',
  fechaVenPago: '2026-12-31',
  importeTotal: 4_000_000,
  nroCmp: 1,
  opcionTransferencia: 'SCA',
  ptovta: 3,
  razonSocialEmi: 'EMISOR ',
  razonSocialRecep: 'RZ - FCE',
  tipoAcep: 'Tacita',
} as const;
const note = (nroCmp: number, estado: 'Recepcionado' | 'Rechazado') => ({
  ...row,
  codTipoCmp: 202,
  estado: { estado, fechaHoraEstado: '2026-11-17T17:00:00' },
  idComprobanteAsociado: { codTipoCmp: 201, CUITEmisor: 20_409_509_763, nroCmp: 1, ptoVta: 3 },
  importeTotal: 100_000,
  nroCmp,
});
const account = {
  arrayNotasDCAsociadas: { comprobante: [note(1, 'Recepcionado'), note(2, 'Rechazado')] },
  arrayRetenciones: { retencion: [{ codTipo: 1, importe: 615_000, porcentaje: 15 }] },
  codCtaCte: 465_936,
  codMoneda: 'PES',
  cotizacionMonedaUlt: 1,
  estadoCtaCte: { estado: 'Aceptada', fechaHoraEstado: '2026-12-11T01:02:45' },
  factura: row,
  importeInicial: 4_000_000,
  saldo: 4_100_000,
  saldoAceptado: 3_485_000,
} as const;
const codes = (codigo: number, descripcion: string) => ({
  arrayErrores: { codigoDescripcion: [{ codigo, descripcion }] },
});
const open = (wsfecred: Answers) =>
  simularArca({
    respuestas: {
      wsfecred: {
        consultarCtaCte: () => ({ consultarCtaCteReturn: { ctaCte: account } }),
        consultarTiposFormasCancelacion: () => ({
          codigoDescripcionReturn: {
            arrayCodigoDescripcion: { codigoDescripcion: [{ codigo: 2, descripcion: 'Transferencia Bancaria' }] },
          },
        }),
        consultarTiposMotivosRechazo: () => ({
          codigoDescripcionReturn: {
            arrayCodigoDescripcion: { codigoDescripcion: [{ codigo: 6, descripcion: 'Falta de entrega' }] },
          },
        }),
        ...wsfecred,
      },
    },
  }).arca.fce;
const authRequest = { cuitRepresentada: 20_333_333_334, sign: 'simulado', token: 'simulado' };
const approve = () => ({ operacionFECredReturn: { resultado: 'A' as const } });

it.each([
  [5_549_862, true],
  [5_549_861.99, false],
])('por %d a un obligado, ¿corresponde? %s', async (monto, corresponde) => {
  const consultarMontoObligadoRecepcion = vi.fn<NonNullable<Answers['consultarMontoObligadoRecepcion']>>(() => ({
    consultarMontoObligadoRecepcionReturn: { montoDesde: 5_549_862, obligado: 'S' },
  }));

  expect(
    await open({ consultarMontoObligadoRecepcion }).corresponde({ cuit: '30-50001091-2', fecha: '2026-12-25', monto }),
  ).toEqual({ corresponde, desde: 5_549_862, obligado: true });
  expect(consultarMontoObligadoRecepcion).toHaveBeenCalledWith({
    authRequest,
    cuitConsultada: 30_500_010_912,
    fechaEmision: '2026-12-25',
  });
});

it('a uno que no está obligado no corresponde, y sin respuesta no se supone', async () => {
  const ask = async (answer: object) =>
    open({
      consultarMontoObligadoRecepcion: () => ({ consultarMontoObligadoRecepcionReturn: answer }),
    }).corresponde({ cuit: '30500010912', monto: 9e9 });

  expect(await ask({ obligado: 'N' })).toEqual({ corresponde: false, obligado: false });
  await expect(ask({})).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
  await expect(ask({ obligado: 'S' })).rejects.toMatchObject({ codigo: 'RESPUESTA_ILEGIBLE' });
  await expect(
    ask({ arrayErroresFormato: { codigoDescripcionString: [{ codigo: 'cvc-1', descripcion: ' mal' }] } }),
  ).rejects.toThrow('cvc-1: mal');
});

it('la cuenta trae la factura, las notas y el saldo en un pedido', async () => {
  const cuenta = await open({}).cuenta(factura);

  expect(cuenta).toMatchObject({
    codigo: 465_936,
    estado: 'aceptada',
    factura: {
      aceptacion: 'tácita',
      autorizacion: '86461071205136',
      emisor: { cuit: '20409509763', nombre: 'EMISOR' },
      estado: 'aceptado',
      numero: 1,
      transferencia: 'SCA',
      vencimientoAceptacion: '2026-12-10',
      vencimientoPago: '2026-12-31',
    },
    notas: [{ corrige: { ...factura, cuitEmisor: '20409509763' }, estado: 'recibido' }, { estado: 'rechazado' }],
    retenciones: [{ importe: 615_000, porcentaje: 15, tipo: 1 }],
    saldo: 4_100_000,
    saldoAceptado: 3_485_000,
  });
});

it('una que no existe es `undefined`; otro error, no', async () => {
  const ask = async (code: number) =>
    open({ consultarCtaCte: () => ({ consultarCtaCteReturn: codes(code, 'x') }) }).cuenta(factura);

  expect(await ask(1102)).toBeUndefined();
  await expect(ask(1100)).rejects.toMatchObject({ codigo: 'ERROR_ARCA' });
});

it('recorre todas las páginas, con el filtro en los nombres de ARCA', async () => {
  const consultarComprobantes = vi.fn<NonNullable<Answers['consultarComprobantes']>>(({ nroPagina = 0 }) => ({
    consultarCmpReturn: {
      arrayComprobantes: { comprobante: [{ ...row, nroCmp: nroPagina }] },
      hayMas: nroPagina < 3 ? 'S' : 'N',
    },
  }));
  const found: ComprobanteFce[] = [];

  for await (const one of open({ consultarComprobantes }).recibidas({
    cuit: '30500010912',
    estado: 'recibido',
    fecha: { desde: '2026-12-01', hasta: '2026-12-31', tipo: 'vencimiento de aceptación' },
    tipo: 201,
  })) {
    found.push(one);
  }

  expect(found.map(({ numero }) => numero)).toEqual([1, 2, 3]);
  expect(consultarComprobantes).toHaveBeenLastCalledWith({
    authRequest,
    codTipoCmp: 201,
    CUITContraparte: 30_500_010_912,
    estadoCmp: 'Recepcionado',
    fecha: { desde: '2026-12-01', hasta: '2026-12-31', tipo: 'VenAcep' },
    nroPagina: 3,
    rolCUITRepresentada: 'Receptor',
  });
});

it('sin resultados no falla, y un estado nuevo de ARCA no corta la lista', async () => {
  const list = async (answer: object) => {
    const found: ComprobanteFce[] = [];

    for await (const one of open({ consultarComprobantes: () => ({ consultarCmpReturn: answer }) }).emitidas()) {
      found.push(one);
    }

    return found;
  };

  expect(await list({ arrayObservaciones: { codigoDescripcion: [{ codigo: 32_767, descripcion: 'x' }] } })).toEqual([]);
  expect(
    await list({ arrayComprobantes: { comprobante: [{ ...row, estado: { ...row.estado, estado: 'Nuevo' } }] } }),
  ).toMatchObject([{ estado: 'desconocido' }]);
  await expect(list({ arrayComprobantes: { comprobante: [{}] } })).rejects.toMatchObject({
    codigo: 'RESPUESTA_ILEGIBLE',
  });
});

it('aceptar con una nota en un estado que no se conoce no manda nada', async () => {
  const aceptarFECred = vi.fn<NonNullable<Answers['aceptarFECred']>>(approve);
  const strange = { ...note(3, 'Recepcionado'), estado: { estado: 'Nuevo', fechaHoraEstado: '2026-11-17T17:00:00' } };
  const fce = open({
    aceptarFECred,
    consultarCtaCte: () => ({
      consultarCtaCteReturn: {
        ctaCte: { ...account, arrayNotasDCAsociadas: { comprobante: [strange as ReturnType<typeof note>] } },
      },
    }),
  });

  await expect(fce.aceptar(factura, { saldoAceptado: 10 })).rejects.toMatchObject({ enviado: false });
  expect(aceptarFECred).not.toHaveBeenCalled();
});

it('aceptar confirma las notas como están en ARCA, y suma las retenciones', async () => {
  const aceptarFECred = vi.fn<NonNullable<Answers['aceptarFECred']>>(approve);
  const result = await open({ aceptarFECred }).aceptar(factura, {
    cbu: '0110599520000012345678',
    pago: { formas: [2], importe: 100 },
    retenciones: [
      { importe: 0.1, porcentaje: 15, tipo: 1 },
      { importe: 0.2, motivo: 'exento', porcentaje: 0, tipo: 2 },
    ],
    saldoAceptado: 4_099_899.7,
  });
  const id = { codTipoCmp: 202, CUITEmisor: 20_409_509_763, ptoVta: 3 };

  expect(result).toEqual({ estado: 'aprobado', observaciones: [] });
  expect(aceptarFECred).toHaveBeenCalledWith({
    authRequest,
    arrayConfirmarNotasDC: {
      confirmarNota: [
        { acepta: 'S', idNota: { ...id, nroCmp: 1 } },
        { acepta: 'N', idNota: { ...id, nroCmp: 2 } },
      ],
    },
    arrayFormasCancelacion: { codigoDescripcion: [{ codigo: 2, descripcion: 'Transferencia Bancaria' }] },
    arrayRetenciones: {
      retencion: [
        { codTipo: 1, importe: 0.1, porcentaje: 15 },
        { codTipo: 2, descMotivo: 'exento', importe: 0.2, porcentaje: 0 },
      ],
    },
    CBUComprador: '0110599520000012345678',
    codMoneda: 'PES',
    cotizacionMonedaUlt: 1,
    idCtaCte: { codCtaCte: 465_936 },
    importeCancelado: 100,
    importeTotalRetPesos: 0.3,
    informaCBU: 'S',
    saldoAceptado: 4_099_899.7,
    tipoCancelacion: 'PAR',
  });
});

it('en otra moneda pide la cotización, y sin CBU lo dice', async () => {
  const aceptarFECred = vi.fn<NonNullable<Answers['aceptarFECred']>>(approve);
  const fce = open({
    aceptarFECred,
    consultarCtaCte: () => ({
      consultarCtaCteReturn: { ctaCte: { ...account, arrayNotasDCAsociadas: undefined, codMoneda: 'DOL' } },
    }),
  });

  await expect(fce.aceptar(factura, { saldoAceptado: 10 })).rejects.toThrow('cotizacion');
  await fce.aceptar(factura, { ajuste: 5, cotizacion: 1400, saldoAceptado: 10 });
  expect(aceptarFECred).toHaveBeenCalledExactlyOnceWith({
    authRequest,
    arrayAjustesOperacion: { ajuste: [{ codigo: 1, importe: 5 }] },
    codMoneda: 'DOL',
    cotizacionMonedaUlt: 1400,
    idCtaCte: { codCtaCte: 465_936 },
    informaCBU: 'N',
    saldoAceptado: 10,
  });
});

it.each([
  ['una CBU corta', { cbu: '123', saldoAceptado: 1 }, 'CBU'],
  ['cotización en pesos', { cotizacion: 2, saldoAceptado: 1 }, 'cotización es 1'],
  ['una forma de pago que no existe', { pago: { formas: [9], importe: 1 }, saldoAceptado: 1 }, 'código 9'],
  ['un pago sin forma', { pago: { formas: [], importe: 1 }, saldoAceptado: 1 }, 'forma de pago'],
])('aceptar con %s no manda nada', async (_name, aceptacion, message) => {
  const aceptarFECred = vi.fn<NonNullable<Answers['aceptarFECred']>>(approve);

  await expect(open({ aceptarFECred }).aceptar(factura, aceptacion)).rejects.toMatchObject({
    enviado: false,
    message: expect.stringContaining(message),
  });
  expect(aceptarFECred).not.toHaveBeenCalled();
});

it('rechazar manda la descripción de ARCA, y pide justificar', async () => {
  const rechazarFECred = vi.fn<NonNullable<Answers['rechazarFECred']>>(() => ({
    operacionFECredReturn: { ...codes(1101, 'Ud no puede'), resultado: 'R' as const },
  }));
  const rechazarNotaDC = vi.fn<NonNullable<Answers['rechazarNotaDC']>>(() => ({
    rechazarNotaDCReturn: { resultado: 'O' as const },
  }));
  const fce = open({ rechazarFECred, rechazarNotaDC });
  const motivos = [{ codigo: 6, justificacion: 'No llegó' }];

  expect(await fce.rechazar(factura, motivos)).toEqual({
    estado: 'rechazado',
    motivos: [{ codigo: 1101, mensaje: 'Ud no puede' }],
  });
  expect(rechazarFECred.mock.calls[0]?.[0].arrayMotivosRechazo).toEqual({
    motivoRechazo: [{ codMotivo: 6, descMotivo: 'Falta de entrega', justificacion: 'No llegó' }],
  });
  expect(await fce.rechazarNota({ ...factura, tipo: 202 }, motivos)).toMatchObject({ estado: 'aprobado' });
  await expect(fce.rechazar(factura, [{ codigo: 6, justificacion: ' ' }])).rejects.toThrow('justificación');
});

it('si se corta después de mandar es dudoso; si no salió, lanza', async () => {
  const pay = async (enviado: boolean) =>
    open({
      informarCancelacionTotalFECred: () => {
        throw new ArcaError('SIN_CONEXION', 'Se cortó.', { enviado });
      },
    }).informarPagoTotal(factura, { formas: [2], importe: 100 });

  expect(await pay(true)).toMatchObject({ error: { codigo: 'SIN_CONEXION' }, estado: 'dudoso' });
  await expect(pay(false)).rejects.toMatchObject({ enviado: false });
});

it('si ARCA no dice si lo hizo, cuenta los errores que mandó', async () => {
  const fce = open({ rechazarFECred: () => ({ operacionFECredReturn: codes(501, 'Error interno') }) });

  expect(await fce.rechazar(factura, [{ codigo: 6, justificacion: 'No llegó' }])).toMatchObject({
    error: { codigo: 'RESPUESTA_ILEGIBLE', message: expect.stringContaining('501 Error interno') as string },
    estado: 'dudoso',
  });
});

it('sin la tabla de ARCA no opina del código, y no manda nada', async () => {
  const rechazarFECred = vi.fn<NonNullable<Answers['rechazarFECred']>>(approve);
  const fce = open({
    consultarTiposMotivosRechazo: () => ({
      codigoDescripcionReturn: {
        arrayErroresFormato: { codigoDescripcionString: [{ codigo: '501', descripcion: 'Error interno' }] },
      },
    }),
    rechazarFECred,
  });

  await expect(fce.rechazar(factura, [{ codigo: 6, justificacion: 'No llegó' }])).rejects.toMatchObject({
    codigo: 'ERROR_ARCA',
    enviado: false,
    message: expect.stringContaining('Error interno') as string,
  });
  expect(rechazarFECred).not.toHaveBeenCalled();
});
