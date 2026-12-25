import { describe, expect, it } from 'vitest';

import { createService } from '../create-service.js';
import { createServices } from '../create-services.js';

/** Los servicios generados contra ARCA testing, sin certificado: `bun run test:arca packages/sdk`. */
const services = createServices({ entorno: 'testing' });

describe('el estado de cada servicio, con lo generado', () => {
  it.concurrent.each([
    ['djprocessorcontribuyente', async () => services.djprocessorcontribuyente.dummy()],
    ['sire-ws', async () => services['sire-ws'].dummy()],
    ['veconsumerws', async () => services.veconsumerws.dummy()],
    ['ws_sr_constancia_inscripcion', async () => services.ws_sr_constancia_inscripcion.dummy()],
    ['ws_sr_padron_a10', async () => services.ws_sr_padron_a10.dummy()],
    ['ws_sr_padron_a100', async () => services.ws_sr_padron_a100.dummy()],
    ['ws_sr_padron_a13', async () => services.ws_sr_padron_a13.dummy()],
    ['ws_sr_padron_a4', async () => services.ws_sr_padron_a4.dummy()],
    ['wsagr', async () => services.wsagr.dummy()],
    ['wsapoc', async () => services.wsapoc.Dummy()],
    ['wsbfe', async () => services.wsbfe.BFEDummy()],
    ['wscdc', async () => services.wscdc.ComprobanteDummy()],
    ['wscpe', async () => services.wscpe.dummy()],
    ['wsct', async () => services.wsct.dummy()],
    ['wsfe', async () => services.wsfe.FEDummy()],
    ['wsfecred', async () => services.wsfecred.dummy()],
    ['wsfex', async () => services.wsfex.FEXDummy()],
    ['wslca', async () => services.wslca.dummy()],
    ['wslpg', async () => services.wslpg.dummy()],
    ['wslsp', async () => services.wslsp.dummy()],
    ['wsltv', async () => services.wsltv.dummy()],
    ['wslum', async () => services.wslum.dummy()],
    ['wsmtxca', async () => services.wsmtxca.dummy()],
    ['wsremazucar', async () => services.wsremazucar.dummy()],
    ['wsremcarne', async () => services.wsremcarne.dummy()],
    ['wsremharina', async () => services.wsremharina.dummy()],
    ['wsseg', async () => services.wsseg.SEGDummy()],
    ['wstabaco', async () => services.wstabaco.dummy()],
  ])('%s', async (_name, dummy) => {
    const answer = JSON.stringify(await dummy());

    expect(answer.match(/"OK"/gi), answer).toHaveLength(3);
  });
});

it('un servicio que el SDK no trae, desde su WSDL', async () => {
  const response = await fetch('https://fwshomo.afip.gov.ar/wsicdb/IcdbService?wsdl');
  const service = createService({ consultas: ['dummy'], nombre: 'wsicdb', wsdl: await response.text() });

  expect(JSON.stringify(await service.llamar('dummy')).match(/"OK"/gi)).toHaveLength(3);
});
