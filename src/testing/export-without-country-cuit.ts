import { ArcaExportGateway } from '../services/arca/arca-export.gateway';

/** Lo que devuelve FEXGetCMP de una E de servicios emitida solo con el ID impositivo: el CUIT del país viene en 0. */
export const ROW_WITHOUT_COUNTRY_CUIT = {
  Actividades: { Actividad: { Id: 620100 } },
  Cae: '76501234567892',
  CanMisMonExt: 'S',
  Cbte_nro: 1,
  Cbte_tipo: 19,
  Cliente: 'ACME LLC',
  Cmps_asoc: null,
  Cuit_pais_cliente: 0,
  Domicilio_cliente: '123 Main St, Miami, FL',
  Dst_cmp: 212,
  Fch_venc_Cae: '20260530',
  Fecha_cbte: '20260520',
  Fecha_pago: '20260520',
  Forma_pago: 'Transferencia Internacional',
  Id: 78,
  Id_impositivo: '12-3456789',
  Idioma_cbte: 1,
  Imp_total: 1500,
  Incoterms: '',
  Incoterms_Ds: '0',
  Items: {
    Item: {
      Pro_bonificacion: 0,
      Pro_codigo: '',
      Pro_ds: 'Consultoría',
      Pro_precio_uni: 1500,
      Pro_qty: 1,
      Pro_total_item: 1500,
      Pro_umed: 7,
    },
  },
  Moneda_ctz: 1450.25,
  Moneda_Id: 'DOL',
  Permiso_existente: '',
  Permisos: null,
  Punto_vta: 4,
  Resultado: 'A',
  Tipo_expo: 2,
};

/** Esa E leída por el gateway de verdad, con lo que cambie de la fila. */
export async function voucherWithoutCountryCuit(changes: Partial<typeof ROW_WITHOUT_COUNTRY_CUIT> = {}) {
  const row = { ...ROW_WITHOUT_COUNTRY_CUIT, ...changes };
  const getCmp = async () => ({
    FEXGetCMPResult: { FEXErr: { ErrCode: 0, ErrMsg: 'OK' }, FEXResultGet: row },
  });
  const gateway = new ArcaExportGateway(
    { wsfexService: { getCmp } } as unknown as ConstructorParameters<typeof ArcaExportGateway>[0],
    async () => ({ Cuit: 20111111112, Sign: 'firma', Token: 'token' }),
  );
  const voucher = await gateway.getVoucher({
    arcaType: row.Cbte_tipo,
    number: row.Cbte_nro,
    pointOfSale: row.Punto_vta,
  });

  if (!voucher) {
    throw new Error('El gateway no leyó la E.');
  }

  return voucher;
}
