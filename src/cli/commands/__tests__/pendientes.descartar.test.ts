import { X509Certificate } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  createSelfSignedCertificate,
  OPENSSL_WARM_UP_TIMEOUT_MS,
  removeSelfSignedCertificates,
} from '../../../lib/security/__tests__/self-signed-certificate';
import { MAX_SENDING_DELAY_MS, SENDING_EXPIRES_MS } from '../../../modules/pending/pending-times';
import type { VoucherRecordStore } from '../../../modules/vouchers/voucher-record-store';
import { failingVoucherRecordStore } from '../../../testing/voucher-record-stores';
import { confirm } from '../../interactive/prompts';

import {
  answering,
  arca,
  arcaIsDown,
  CAE,
  discard,
  EXPIRED,
  exportInvoice,
  FAMILIES,
  HALF_MATCH,
  IN_FLIGHT,
  inArca,
  invoice,
  MINUTE,
  mustRecord,
  neverSent,
  NO_ANSWER,
  plain,
  queries,
  queue,
  resend,
  rowOf,
  rows,
  run,
  savedVoucher,
  seen,
  sent,
  stateOf,
  usePendingCommands,
  writeConfig,
} from './pendientes.fixture';

/**
 * `arcli pendientes descartar <id…>`: sacar de la cola lo que ya se resolvió. Lo que no puede pasar nunca es descartar una
 * venta que se emitió, ni una que todavía puede estar viajando a ARCA. Las carreras entre procesos de verdad, en
 * src/cli/__tests__/e2e/pending-emission.e2e.ts.
 *
 * Lo que eligieron estos tests y el plan no fija:
 *
 * - El `--json` es `{ entorno, descartados, yaEmitidos, sinDescartar, resultados, avisos }`, con un resultado por pendiente
 *   (`DiscardResult`). Sale siempre en stdout, también si alguno no se descartó.
 * - Exit 0 si ninguno de los pedidos sigue pendiente (se descartó o ya estaba emitido); si no, 1 y
 *   `PENDING_NOT_DISCARDED` en stderr.
 * - Con `--confirmar`, uno que recién ahora resulta dudoso no se descarta: queda a revisar, y se descarta si se lo vuelve a
 *   pedir. Nadie había visto que podía estar emitido.
 */
vi.mock('../../interactive/prompts', async (original) => ({
  ...(await original<typeof import('../../interactive/prompts')>()),
  confirm: vi.fn(),
}));

/** Si está, `comprobantes.db` es esta. */
const data = vi.hoisted(() => ({ records: undefined as undefined | VoucherRecordStore }));

vi.mock('../../../services/data', async (original) => {
  const actual = await original<typeof import('../../../services/data')>();

  return {
    ...actual,
    openSqliteVoucherRecordStore: (options: Parameters<typeof actual.openSqliteVoucherRecordStore>[0]) =>
      data.records ?? actual.openSqliteVoucherRecordStore(options),
  };
});

usePendingCommands();

const FREE_SEEN = { hecho: 'numero-libre' } as const;
const REJECTED = { error: { codigo: '10016', texto: 'Fecha fuera de rango' }, hecho: 'rechazado' } as const;
const SERVICES = [
  ['fc', invoice],
  ['fe', exportInvoice],
] as const;

const descartar = (...args: readonly string[]) => run('pendientes', 'descartar', ...args);

describe('cada familia', () => {
  it.each(FAMILIES)(
    '$name: el que está en ARCA queda emitido, el que no está se descarta y el del número de otro también',
    async ({ request }) => {
      const issued = await sent(request(41));
      const free = await sent(request(42));
      const taken = await sent(request(43));

      inArca(request(41));
      inArca(request(43), { Imp_total: 99_999, ImpTotal: 99_999 });

      const { code, json, stderr } = await discard(issued.id, free.id, taken.id);
      const same = { puntoVenta: issued.puntoVenta, tipoArca: issued.tipo };

      expect(json).toMatchObject({
        descartados: 2,
        entorno: 'testing',
        resultados: [
          { ...same, cae: CAE, id: issued.id, motivo: null, numero: 41, resultado: 'ya-emitido' },
          { ...same, cae: null, id: free.id, motivo: null, numero: 42, resultado: 'descartado' },
          { ...same, cae: null, id: taken.id, motivo: null, resultado: 'descartado' },
        ],
        sinDescartar: 0,
        yaEmitidos: 1,
      });
      expect([code, stderr]).toEqual([0, '']);
      expect([issued, free, taken].map(({ id }) => stateOf(id))).toEqual([
        'emitido',
        'descartado (persona)',
        'descartado (persona)',
      ]);
      expect(rowOf(issued.id).cae).toBe(CAE);
      expect(await savedVoucher()).toMatchObject({
        cae: CAE,
        numero: 41,
        puntoVenta: issued.puntoVenta,
        tipo: issued.tipo,
        totalCentavos: issued.totalCentavos,
      });

      // Se pregunta por ese comprobante: el mismo número existe en otros tipos y puntos de venta.
      const { body } = queries()[0]!;

      expect(body).toMatch(new RegExp(`Cbte_?tipo>${issued.tipo}<`, 'i'));
      expect(body).toMatch(new RegExp(`(PtoVta|Punto_vta)>${issued.puntoVenta}<`));
      expect(body).toMatch(/Cbte_?nro>41</i);
    },
  );
});

describe('está en ARCA y es el nuestro: nunca se descarta', () => {
  it.each(SERVICES)('%s: en una terminal lo dice con su CAE, sin preguntar', async (_name, request) => {
    const { id } = await sent(request());

    inArca(request());
    answering(true);

    const result = await descartar(id);

    expect(confirm).not.toHaveBeenCalled();
    expect(stateOf(id)).toBe('emitido');
    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/ya (está|estaba|se había) emitid/i);
    expect(seen(result)).toContain(CAE);
  });

  it.each([
    ['ya se había visto su número libre', { events: [NO_ANSWER, FREE_SEEN] }],
    ['estaba a revisar por dudoso', { events: [NO_ANSWER, HALF_MATCH] }],
    ['el proceso murió esperando la respuesta', { events: [] }],
    ['se mandó recién y sigue enviando', { agoMs: IN_FLIGHT, events: [] }],
    ['se mandó recién y quedó sin confirmar', { agoMs: IN_FLIGHT }],
  ])('%s', async (_name, options) => {
    const { id } = await sent(invoice(), options);

    inArca(invoice());

    const { json } = await discard(id);

    expect(json.resultados).toMatchObject([{ cae: CAE, id, resultado: 'ya-emitido' }]);
    expect(stateOf(id)).toBe('emitido');
    expect(await savedVoucher()).toMatchObject({ cae: CAE, numero: 41 });
  });

  it('ARCA lo había rechazado en un reintento, pero salió el envío anterior', async () => {
    const first = await sent(invoice(), { agoMs: 3 * EXPIRED, events: [NO_ANSWER, FREE_SEEN] });
    const again = await resend(first, 2 * EXPIRED);

    await mustRecord(queue(2 * EXPIRED), again, REJECTED);
    inArca(invoice());
    await discard(first.id);

    expect(stateOf(first.id)).toBe('emitido');
  });

  it('el comprobante se guarda con lo que ARCA no tiene: la descripción, el nombre, el cliente y el lote', async () => {
    const { id } = await sent(invoice(), {
      contexto: {
        clienteId: 'cliente-1',
        condicionVenta: 'Contado',
        descripcion: 'Clases de noviembre',
        receptorDomicilio: 'Calle Ficticia 123',
        receptorNombre: 'Juana Prueba',
      },
      lote: { id: 'lote-1', orden: 1 },
    });

    inArca(invoice());
    await discard(id);

    expect(await savedVoucher()).toMatchObject({
      clienteId: 'cliente-1',
      condicionVenta: 'Contado',
      descripcion: 'Clases de noviembre',
      loteId: 'lote-1',
      receptorDomicilio: 'Calle Ficticia 123',
      receptorNombre: 'Juana Prueba',
    });
  });

  it('a un consumidor final sin identificar avisa que puede ser una venta igual de otro programa', async () => {
    const request = invoice(41, { DocNro: 0, DocTipo: 99 });
    const { id } = await sent(request);

    inArca(request);

    const { json } = await discard(id);

    expect(json.resultados).toMatchObject([{ resultado: 'ya-emitido' }]);
    expect(json.avisos).toEqual([expect.stringMatching(/venta igual de otro programa/)]);
  });

  it.each(['disk-full', 'locked'] as const)(
    'sin poder guardarlo en comprobantes.db (%s) da el CAE y lo avisa',
    async (reason) => {
      const { id } = await sent(invoice());

      inArca(invoice());
      data.records = failingVoucherRecordStore(reason);

      try {
        const result = await discard(id);

        expect(result.json.resultados).toMatchObject([{ cae: CAE, resultado: 'ya-emitido' }]);
        expect(plain(`${result.stdout} ${result.stderr}`)).toMatch(/no se pudo guardar/i);
        expect(stateOf(id)).not.toMatch(/descartado/);
      } finally {
        data.records = undefined;
      }
    },
  );
});

describe('su número está libre', () => {
  it.each(SERVICES)('%s: pregunta, con el "no" marcado, y lo descarta', async (_name, request) => {
    const { id } = await sent(request());
    let whenAsked = '';

    answering(true, () => {
      whenAsked = stateOf(id);
    });

    const result = await descartar(id);

    expect(confirm).toHaveBeenCalledOnce();
    expect(vi.mocked(confirm).mock.calls[0]?.[4]).toMatchObject({ defaultAnswer: false });
    expect(whenAsked).toBe('sin-confirmar');
    expect(stateOf(id)).toBe('descartado (persona)');
    expect(result.code).toBe(0);
    expect(seen(result)).toMatch(/descart/i);
  });

  it.each([
    ['No', false],
    ['Ctrl+C', Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' })],
  ])('con %s sigue pendiente y el exit code lo dice', async (_name, answer) => {
    const { id } = await sent(invoice());

    answering(answer);

    expect((await descartar(id)).code).toBe(1);
    expect(stateOf(id)).toBe('sin-confirmar');
  });

  it('uno que ARCA rechazó en un reintento también se descarta', async () => {
    const first = await sent(invoice(), { agoMs: 3 * EXPIRED, events: [NO_ANSWER, FREE_SEEN] });

    await mustRecord(queue(2 * EXPIRED), await resend(first, 2 * EXPIRED), REJECTED);

    expect((await discard(first.id)).json.descartados).toBe(1);
    expect(stateOf(first.id)).toBe('descartado (persona)');
  });
});

describe('todavía puede estar viajando a ARCA: no se descarta', () => {
  const left = (SENDING_EXPIRES_MS - IN_FLIGHT) / MINUTE;

  it.each(
    SERVICES.flatMap(([name, request]) => [
      [name, 'enviando', request, []] as const,
      [name, 'sin confirmar', request, [NO_ANSWER]] as const,
      [name, 'sin confirmar y visto libre', request, [NO_ANSWER, FREE_SEEN]] as const,
    ]),
  )('%s %s: dice cuánto falta y no pregunta', async (_name, _state, request, events) => {
    const { id } = await sent(request(), { agoMs: IN_FLIGHT, events });
    const before = stateOf(id);

    answering(true);

    const result = await descartar(id);

    expect(confirm).not.toHaveBeenCalled();
    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(new RegExp(`\\b${left} minutos`));
    expect(stateOf(id)).toBe(before);
  });

  it('--confirmar no lo saltea', async () => {
    const { id } = await sent(invoice(), { agoMs: IN_FLIGHT });
    const { code, json, stderr } = await discard(id);

    expect(json).toMatchObject({
      descartados: 0,
      resultados: [
        {
          id,
          mensaje: expect.stringContaining(`${left} minutos`) as string,
          motivo: 'en-viaje',
          resultado: 'sin-descartar',
        },
      ],
      sinDescartar: 1,
    });
    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'PENDING_NOT_DISCARDED' });
    expect(stateOf(id)).toBe('sin-confirmar');
  });

  it.each([
    ['un segundo antes del límite, no', SENDING_EXPIRES_MS - 1000, 'sin-descartar'],
    ['un segundo después, sí', SENDING_EXPIRES_MS + 1000, 'descartado'],
  ])('%s', async (_name, agoMs, resultado) => {
    const { id } = await sent(invoice(), { agoMs });

    expect((await discard(id)).json.resultados).toMatchObject([{ resultado }]);
  });

  it.each([
    ['otro', { ImpTotal: 99_999 }],
    ['uno dudoso', { CbteFch: '20261117' }],
  ])('si se está enviando y su número lo tiene %s, tampoco: lo dice quien lo mandó', async (_name, changes) => {
    const { id } = await sent(invoice(), { agoMs: IN_FLIGHT, events: [] });

    inArca(invoice(), changes);
    answering(true);

    const result = await descartar(id);

    expect(confirm).not.toHaveBeenCalled();
    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(new RegExp(`\\b${left} minutos`));
    expect(stateOf(id)).toBe('enviando');
  });

  it('cuenta desde el último envío, no desde el primero', async () => {
    const first = await sent(invoice(), { agoMs: 10 * EXPIRED, events: [NO_ANSWER, FREE_SEEN] });

    await mustRecord(queue(IN_FLIGHT), await resend(first, IN_FLIGHT), NO_ANSWER);

    expect((await discard(first.id)).json.resultados).toMatchObject([{ motivo: 'en-viaje' }]);
    expect(stateOf(first.id)).toBe('sin-confirmar');
  });

  it('cuenta hasta que se consultó, no hasta que ARCA contestó', async () => {
    const { id } = await sent(invoice(), { agoMs: SENDING_EXPIRES_MS - 1000 });

    // Lo que ARCA vio libre fue antes del límite, aunque la respuesta llegue después.
    arca().respond((operation) => {
      if (operation === 'FECompConsultar') {
        vi.setSystemTime(Date.now() + 2000);
      }

      return undefined;
    });

    expect((await discard(id)).json.descartados).toBe(0);
    expect(stateOf(id)).toBe('sin-confirmar');
  });

  it('un rechazo no alcanza: antes de ese envío pudo haber otro, y se espera igual', async () => {
    const first = await sent(invoice(), { agoMs: MAX_SENDING_DELAY_MS * 2, events: [NO_ANSWER, FREE_SEEN] });

    await mustRecord(queue(MINUTE), await resend(first, MINUTE), REJECTED);

    expect((await discard(first.id)).json.resultados).toMatchObject([{ motivo: 'en-viaje' }]);
    expect(stateOf(first.id)).toBe('a-revisar (rechazado)');
  });
});

describe('su número lo ocupa otro, o es dudoso: muestra qué hay y pregunta', () => {
  const OTHER = [
    ['fc, otro total', invoice, { ImpTotal: 99_999 }, /99\.999/],
    ['fe, otro total', exportInvoice, { Imp_total: 99_999 }, /99\.999/],
    ['fc, otra fecha', invoice, { CbteFch: '20261117' }, /17\/11\/2026/],
    ['fe, otra fecha', exportInvoice, { Fecha_cbte: '20261117' }, /17\/11\/2026/],
  ] as const;

  it.each(OTHER)('%s: con "sí" se descarta', async (_name, request, changes, shown) => {
    const { id } = await sent(request());

    inArca(request(), changes);
    answering(true);

    const result = await descartar(id);

    expect(confirm).toHaveBeenCalledOnce();
    expect(seen(result)).toMatch(shown);
    expect(stateOf(id)).toBe('descartado (persona)');
    expect(result.code).toBe(0);
    expect(await savedVoucher()).toBeUndefined();
  });

  it.each(OTHER)('%s: con "no" sigue en la cola', async (_name, request, changes) => {
    const { id } = await sent(request());

    inArca(request(), changes);
    answering(false);

    expect((await descartar(id)).code).toBe(1);
    expect(stateOf(id)).toMatch(/^(sin-enviar|a-revisar \(dudoso\))$/);
  });

  const DOUBTFUL = [
    ['otra fecha', { CbteFch: '20261117' }],
    ['no se puede leer', { CbteFch: 'x' }],
    ['coincide, pero sin CAE', { CodAutorizacion: '' }],
  ] as const;

  it.each(DOUBTFUL)('con --confirmar, uno que recién ahora es dudoso no se descarta: %s', async (_name, changes) => {
    const { id } = await sent(invoice());

    inArca(invoice(), changes);

    const { code, json } = await discard(id);

    expect(json.resultados).toMatchObject([{ motivo: 'dudoso', resultado: 'sin-descartar' }]);
    expect(code).toBe(1);
    expect(stateOf(id)).toBe('a-revisar (dudoso)');
  });

  it('con --confirmar, uno que ya estaba a revisar por dudoso se descarta', async () => {
    const { id } = await sent(invoice(), { events: [NO_ANSWER, HALF_MATCH] });

    inArca(invoice(), { CbteFch: '20261117' });

    expect((await discard(id)).json.resultados).toMatchObject([{ resultado: 'descartado' }]);
    expect(queries()).toHaveLength(1);
    expect(stateOf(id)).toBe('descartado (persona)');
  });

  it('la misma venta cargada dos veces, y ARCA tiene una: esa queda emitida y la otra, a revisar', async () => {
    const first = await sent(invoice(), { agoMs: 2 * EXPIRED });
    const second = await sent(invoice());

    inArca(invoice());

    const { code, json } = await discard(first.id, second.id);

    expect(json.resultados).toMatchObject([
      { cae: CAE, resultado: 'ya-emitido' },
      { motivo: 'dudoso', resultado: 'sin-descartar' },
    ]);
    expect(code).toBe(1);
    expect([stateOf(first.id), stateOf(second.id)]).toEqual(['emitido', 'a-revisar (dudoso)']);
  });

  it('otro pendiente se está mandando con el mismo número: no se sabe de cuál es, y se espera', async () => {
    const { id } = await sent(invoice());
    const rival = await sent(invoice(), { agoMs: IN_FLIGHT, events: [] });

    inArca(invoice());

    expect((await discard(id)).json.resultados).toMatchObject([{ motivo: 'en-viaje', resultado: 'sin-descartar' }]);
    expect([stateOf(id), stateOf(rival.id)]).toEqual(['sin-confirmar', 'enviando']);
  });
});

describe('el mensaje nombra la venta, no un comprobante que existe y es de otra', () => {
  const NAMED = { contexto: { receptorNombre: 'Juana Prueba' } };

  it('una que perdió su número: sin ese número, con a quién y por cuánto', async () => {
    const { id } = await sent(invoice(), {
      ...NAMED,
      events: [NO_ANSWER, { hallazgo: { cae: CAE }, hecho: 'numero-de-otro' }],
    });

    answering(false);

    const refused = seen(await descartar(id));

    vi.mocked(confirm).mockResolvedValue(true);

    const discarded = seen(await descartar(id));

    for (const text of [refused, discarded]) {
      expect(text).not.toMatch(/0*2-0*41\b/);
      expect(text).toContain(id.slice(0, 8));
      expect(text).toContain('Factura C del punto de venta 2');
      expect(text).toContain('Juana Prueba');
      expect(text).toContain('$ 1.234,35');
    }

    // Y después, al volver a pedirla.
    expect(seen(await descartar(id))).toMatch(/Factura C del punto de venta 2 .*: ya estaba descartado/);
  });

  it.each([
    ['es de otro', { ImpTotal: 99_999 }],
    ['puede ser el mismo', { CbteFch: '20261117' }],
  ])('su número %s: dice que lo descartado es la venta pendiente y que ese sigue emitido', async (_name, changes) => {
    const { id } = await sent(invoice(), NAMED);

    inArca(invoice(), changes);
    answering(true);

    const text = plain((await descartar(id)).stdout);

    expect(text).toMatch(/Factura C del punto de venta 2 .*Juana Prueba.*: la venta pendiente se descartó/);
    // La pregunta puede nombrar el que se mandó; lo que se descartó, no.
    expect(text).not.toMatch(/Factura C 0*2-0*41:/);
    expect(text).toMatch(/00002-00000041.* sigue emitido/);
  });

  it('si se contesta que no, tampoco la nombra con el número de otro', async () => {
    const { id } = await sent(invoice(), NAMED);

    inArca(invoice(), { ImpTotal: 99_999 });
    answering(false);

    expect(seen(await descartar(id))).not.toMatch(/Factura C 0*2-0*41/);
  });

  it('con el número libre, lo nombra', async () => {
    const { id } = await sent(invoice(), NAMED);

    expect((await discard(id)).json.resultados[0]?.mensaje).toMatch(/^Factura C 00002-00000041: se descartó/);
  });
});

describe('avisa el certificado que usa', () => {
  const GENERAL = 'El certificado de testing vence';
  const OWN = 'El certificado de exportación de testing vence';

  beforeAll(() => {
    createSelfSignedCertificate(10);
    createSelfSignedCertificate(12);
  }, OPENSSL_WARM_UP_TIMEOUT_MS);
  afterAll(removeSelfSignedCertificates);

  it.each([
    { expected: [OWN], hasOwn: true, name: 'solo la E, con certificado propio', requests: [exportInvoice] },
    { expected: [GENERAL], hasOwn: false, name: 'solo la E, sin certificado propio', requests: [exportInvoice] },
    { expected: [GENERAL], hasOwn: false, name: 'A, B y C', requests: [invoice] },
    { expected: [GENERAL], hasOwn: false, name: 'las dos con el mismo: una vez', requests: [invoice, exportInvoice] },
    { expected: [GENERAL, OWN], hasOwn: true, name: 'las dos: los dos', requests: [exportInvoice, invoice] },
  ])('$name', async ({ expected, hasOwn, requests }) => {
    const general = createSelfSignedCertificate(10);
    const own = createSelfSignedCertificate(12);

    // Los certificados de prueba vencen contando desde hoy, no desde el reloj quieto.
    vi.setSystemTime(new Date(new X509Certificate(general.pem).validTo).getTime() - 5 * 24 * 60 * MINUTE);

    const ids: string[] = [];

    for (const request of requests) {
      ids.push((await sent(request())).id);
    }

    writeConfig({
      cert: { testing: general.certPath },
      exportacion: hasOwn ? { cert: { testing: own.certPath }, key: { testing: own.keyPath } } : {},
      key: { testing: general.keyPath },
    });

    const { stdout } = await run('pendientes', 'descartar', ...ids, '--confirmar', '--json');
    const { avisos } = JSON.parse(stdout) as { readonly avisos: readonly string[] };

    expect([...avisos].sort()).toEqual([...expected].sort().map((text) => expect.stringContaining(text) as string));
  });
});

describe('se había pedido guardar al receptor como cliente', () => {
  it.each([
    { guardarCliente: true, how: /`arcli clientes agregar --dni 12345678 /, name: 'fc', request: invoice },
    { guardarCliente: 'juana', how: /--dni 12345678 .*--alias juana/, name: 'fc, con alias', request: invoice },
    {
      guardarCliente: true,
      how: /`arcli clientes agregar --nombre .*--pais-destino \d+/,
      name: 'fe',
      request: exportInvoice,
    },
  ] as const)(
    '$name: al recuperarlo avisa que no se guardó y cómo agregarlo',
    async ({ guardarCliente, how, request }) => {
      const { id } = await sent(request(), { entrada: { guardarCliente } });

      inArca(request());

      const { json } = await discard(id);

      expect(json.resultados).toMatchObject([{ resultado: 'ya-emitido' }]);
      expect(json.avisos).toEqual([expect.stringMatching(/cliente.* no se guardó/)]);
      expect(json.avisos[0]).toMatch(how);
    },
  );

  it('si se descarta, no', async () => {
    const { id } = await sent(invoice(), { entrada: { guardarCliente: true } });

    expect((await discard(id)).json.avisos).toEqual([]);
  });
});

describe('ARCA no contesta: no se descarta', () => {
  it.each([
    ['la consulta', undefined],
    ['el login', ['loginCms']],
  ])('%s, aunque antes se haya visto el número libre', async (_name, operations) => {
    const billing = await sent(invoice(), { events: [NO_ANSWER, FREE_SEEN] });
    const exported = await sent(exportInvoice(), { events: [NO_ANSWER, FREE_SEEN] });
    const doubtful = await sent(invoice(42), { events: [NO_ANSWER, HALF_MATCH] });

    arcaIsDown(operations);

    const { code, json } = await discard(billing.id, exported.id, doubtful.id);

    expect(json.resultados.map(({ motivo }) => motivo)).toEqual(Array(3).fill('arca-no-contesta'));
    expect(code).toBe(1);
    expect([billing, exported, doubtful].map(({ id }) => stateOf(id))).toEqual([
      'sin-confirmar',
      'sin-confirmar',
      'a-revisar (dudoso)',
    ]);
  });

  it('en una terminal no pregunta', async () => {
    const { id } = await sent(invoice());

    arcaIsDown();
    answering(true);

    const result = await descartar(id);

    expect(confirm).not.toHaveBeenCalled();
    expect(result.code).toBe(1);
    expect(seen(result)).toMatch(/ARCA/);
    expect(stateOf(id)).toBe('sin-confirmar');
  });
});

describe('uno que nunca se mandó', () => {
  it('no consulta a ARCA ni espera', async () => {
    const { id } = await neverSent();

    arcaIsDown(['loginCms', 'FECompConsultar']);

    expect((await discard(id)).json.resultados).toMatchObject([{ numero: null, resultado: 'descartado' }]);
    expect(arca().requests).toEqual([]);
    expect(stateOf(id)).toBe('descartado (persona)');
  });

  it('en una terminal pregunta igual', async () => {
    const { id } = await neverSent();

    answering(false);
    await descartar(id);

    expect(confirm).toHaveBeenCalledOnce();
    expect(stateOf(id)).toBe('sin-enviar');
  });
});

describe('otro ARCLI lo cambió con la pregunta abierta: no se descarta y se avisa', () => {
  it.each<[string, (id: string) => Promise<unknown>, string]>([
    ['lo volvió a mandar', async (id) => await resend((await queue().find(id))!), 'enviando'],
    [
      'lo volvió a mandar y tampoco hubo respuesta',
      async (id) => await mustRecord(queue(), await resend((await queue().find(id))!), NO_ANSWER),
      'sin-confirmar',
    ],
    // Sigue en el mismo intento: el intento solo no alcanza para darse cuenta.
    [
      'vio que puede estar emitido',
      async (id) => await mustRecord(queue(), (await queue().find(id))!, HALF_MATCH),
      'a-revisar (dudoso)',
    ],
    [
      'recibió el CAE',
      async (id) =>
        await mustRecord(queue(), (await queue().find(id))!, {
          cae: CAE,
          fuente: 'respuesta',
          hecho: 'emitido',
          numero: 41,
        }),
      'emitido',
    ],
  ])('%s', async (_name, change, state) => {
    const { id } = await sent(invoice());

    answering(true, () => change(id));

    const result = await descartar(id);

    expect(confirm).toHaveBeenCalledOnce();
    expect(stateOf(id)).toBe(state);
    expect(seen(result)).toMatch(/otro ARCLI/i);
    // Emitido ya no está pendiente.
    expect(result.code).toBe(state === 'emitido' ? 0 : 1);
  });

  it('uno que nunca se había mandado, y otro ARCLI lo mandó', async () => {
    const pending = await neverSent();

    answering(true, () => queue().take(pending, invoice(41, { PtoVta: 3 })));

    expect((await descartar(pending.id)).code).toBe(1);
    expect(stateOf(pending.id)).toBe('enviando');
  });
});

describe('sin terminal, o con --json, hace falta --confirmar', () => {
  it.each([
    ['sin terminal', [], false],
    ['--json en una terminal', ['--json'], true],
  ])('%s: error de entrada, sin consultar ni tocar nada', async (_name, args, terminal) => {
    const { id } = await sent(invoice());

    if (terminal) {
      answering(true);
    }

    const { code, stderr, stdout } = await descartar(id, ...args);

    expect(code).toBe(1);
    expect(plain(stderr)).toContain('--confirmar');
    expect(stdout).toBe('');
    expect(confirm).not.toHaveBeenCalled();
    expect(arca().requests).toEqual([]);
    expect(stateOf(id)).toBe('sin-confirmar');

    if (args.length > 0) {
      expect(JSON.parse(stderr)).toMatchObject({ codigo: 'INPUT_VALIDATION_ERROR' });
    }
  });

  it('--confirmar en una terminal no pregunta', async () => {
    const { id } = await sent(invoice());

    answering(false);

    expect((await descartar(id, '--confirmar')).code).toBe(0);
    expect(confirm).not.toHaveBeenCalled();
    expect(stateOf(id)).toBe('descartado (persona)');
  });
});

describe('los ids', () => {
  it('uno que falla no frena a los demás', async () => {
    const recent = await sent(invoice(41), { agoMs: IN_FLIGHT });
    const free = await sent(invoice(42));
    const missing = '00000000-0000-4000-8000-000000000000';
    const { code, json, stderr } = await discard(missing, recent.id, free.id);

    expect(json).toMatchObject({
      descartados: 1,
      resultados: [
        { cae: null, id: missing, motivo: 'no-existe', numero: null, puntoVenta: null, tipoArca: null },
        { id: recent.id, motivo: 'en-viaje' },
        { id: free.id, motivo: null },
      ],
      sinDescartar: 2,
    });
    expect(code).toBe(1);
    expect(JSON.parse(stderr)).toMatchObject({ codigo: 'PENDING_NOT_DISCARDED' });
    expect(stateOf(free.id)).toBe('descartado (persona)');
  });

  it('en texto nombra el que no existe', async () => {
    await sent(invoice());

    const result = await descartar('no-es-un-id', '--confirmar');

    expect(result.code).toBe(1);
    expect(seen(result)).toContain('no-es-un-id');
    expect(rows().map(({ estado }) => estado)).toEqual(['sin-confirmar']);
  });

  it('repetido, entero o abreviado, se hace una vez y se avisa', async () => {
    const { id } = await sent(invoice());
    const { code, json } = await discard(id, id.slice(0, 8), id);

    expect(json).toMatchObject({ descartados: 1, resultados: [{ id, resultado: 'descartado' }], sinDescartar: 0 });
    expect(json.resultados).toHaveLength(1);
    expect(json.avisos.join(' ')).toMatch(/repetid/i);
    expect(code).toBe(0);
  });

  it('abreviado, el resultado trae el id entero', async () => {
    const { id } = await sent(invoice());

    expect((await discard(id.slice(0, 8))).json.resultados).toMatchObject([{ id, resultado: 'descartado' }]);
  });

  it('abreviado y ambiguo no descarta ninguno', async () => {
    const byStart = new Map<string, string>();
    let ambiguous: string | undefined;

    // Con 16 letras posibles, dos de los primeros 17 empiezan igual.
    for (let number = 1; ambiguous === undefined; number += 1) {
      const { id } = await sent(invoice(number));
      const start = id.slice(0, 1);

      ambiguous = byStart.has(start) ? start : undefined;
      byStart.set(start, id);
    }

    const { code, json } = await discard(ambiguous);

    expect(json.resultados).toMatchObject([{ id: ambiguous, motivo: 'ambiguo', resultado: 'sin-descartar' }]);
    expect(code).toBe(1);
    expect(new Set(rows().map(({ estado }) => estado))).toEqual(new Set(['sin-confirmar']));
  });

  // `descartar "$ID"` con la variable vacía: todos los ids empiezan con nada.
  it.each([[''], [' '], ['%'], ['_']])('"%s" no es la abreviatura del único que hay', async (typed) => {
    const { id } = await sent(invoice());

    expect((await descartar(typed, '--confirmar')).code).toBe(1);
    expect(stateOf(id)).toBe('sin-confirmar');
  });

  it('uno que ya se había descartado lo dice, sin consultar', async () => {
    const { id } = await sent(invoice(), { events: [NO_ANSWER, FREE_SEEN, { hecho: 'descartado' }] });
    const { code, json } = await discard(id);

    expect(json.resultados).toMatchObject([{ id, motivo: 'ya-descartado', resultado: 'sin-descartar' }]);
    expect(code).toBe(1);
    expect(arca().requests).toEqual([]);
  });

  it('varios en una terminal: una pregunta por cada uno, y cada respuesta vale para el suyo', async () => {
    const first = await sent(invoice(41));
    const second = await sent(invoice(42));

    answering(true);
    vi.mocked(confirm).mockResolvedValueOnce(false);

    const result = await descartar(first.id, second.id);

    expect(confirm).toHaveBeenCalledTimes(2);
    expect([stateOf(first.id), stateOf(second.id)]).toEqual(['sin-confirmar', 'descartado (persona)']);
    expect(result.code).toBe(1);
  });

  it('Ctrl+C en una pregunta no sigue con los demás', async () => {
    const first = await sent(invoice(41));
    const second = await sent(invoice(42));

    answering(Object.assign(new Error('User force closed the prompt'), { name: 'ExitPromptError' }));

    expect((await descartar(first.id, second.id)).code).toBe(1);
    expect(confirm).toHaveBeenCalledOnce();
    expect([stateOf(first.id), stateOf(second.id)]).toEqual(['sin-confirmar', 'sin-confirmar']);
  });

  it('uno que ya se había emitido lo dice con su CAE, sin consultar', async () => {
    const { id } = await sent(invoice(), {
      events: [{ cae: CAE, fuente: 'respuesta', hecho: 'emitido', numero: 41 }],
    });
    const { code, json } = await discard(id);

    expect(json.resultados).toMatchObject([{ cae: CAE, id, resultado: 'ya-emitido' }]);
    expect(code).toBe(0);
    expect(arca().requests).toEqual([]);
    expect(stateOf(id)).toBe('emitido');
  });
});

describe('cada entorno, por su lado', () => {
  it('uno de producción no se encuentra desde testing', async () => {
    const { id } = await sent(invoice(), { environment: 'produccion' });
    const { json } = await discard(id);

    expect(json).toMatchObject({ entorno: 'testing', resultados: [{ motivo: 'no-existe' }] });
    expect(stateOf(id, 'produccion')).toBe('sin-confirmar');
  });

  it.each([
    ['fc', invoice, 'servicios1.afip.gov.ar'],
    ['fe', exportInvoice, 'servicios1.afip.gov.ar'],
  ] as const)('%s con --produccion: consulta en producción', async (_name, request, host) => {
    const { id } = await sent(request(), { environment: 'produccion' });

    inArca(request());

    const { json } = await discard(id, '--produccion');

    expect(json).toMatchObject({ entorno: 'produccion', yaEmitidos: 1 });
    expect(new Set(queries().map((query) => query.host))).toEqual(new Set([host]));
    expect(await savedVoucher(CAE, 'produccion')).toMatchObject({ cae: CAE });
    expect(await savedVoucher(CAE, 'testing')).toBeUndefined();
  });
});
