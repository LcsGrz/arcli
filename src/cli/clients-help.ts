import { compactList, section } from './help-format';

/*
 * La ayuda de `arcli clientes` y sus subcomandos (CLIENTES-1), aparte de help.ts para no seguir agrandándolo.
 */

export function createClientsHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Guardar tus clientes en esta computadora: documento, razón social, condición de IVA, domicilio, emails y notas.',
        'Encontrarlos por alias, documento o parte del nombre. Funciona sin certificado ni conexión.',
        'Guardar lo que casi siempre les facturás (valores habituales): --cliente lo usa si no escribís otra cosa.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli clientes',
        'arcli clientes acme',
        'arcli clientes agregar --cuit 30-54668997-9 --nombre "ACME S.A." --alias acme',
        'arcli clientes ver acme',
        'arcli clientes editar acme --email compras@example.com',
        'arcli clientes eliminar acme',
        'arcli clientes --exportar clientes.xlsx',
      ]),
    ),
    '',
    section(
      'Dónde quedan',
      compactList([
        'En la carpeta de datos de ARCLI, solo en esta computadora: arcli datos te dice dónde.',
        'Al eliminar uno se vacían sus datos, pero las copias diarias lo guardan hasta 7 días.',
        'Si la carpeta de datos está sincronizada (iCloud, OneDrive, Dropbox), tus clientes se suben a la nube.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createClientsAddHelp(): string {
  return [
    '',
    section(
      'Qué hace falta',
      compactList([
        'La razón social (--nombre) o el documento (--cuit, --cuil o --dni). Lo demás es opcional.',
        'Uno del exterior va sin documento, con --pais-destino y, si los tenés, --cuit-pais y --id-impositivo.',
        '--pais-destino acepta el código de ARCA (212) o el nombre; con el nombre consulta la tabla de países en ARCA, con el certificado.',
        'Valores habituales: a uno de acá, --concepto, --descripcion, --alicuota, --moneda, --condicion-venta y --cuenta (una cuenta bancaria guardada, para sus FCE); a uno del exterior, --descripcion, --moneda, --tipo-expo, --idioma, --incoterm y --forma-pago. Uno de la otra familia es un error.',
      ]),
    ),
    '',
    section(
      'Padrón',
      compactList([
        'Con --cuit, en producción y con consultarPadron prendido, completa razón social, condición de IVA y domicilio que falten. Lo que escribiste gana.',
        'Si el padrón no contesta, lo guarda igual y te avisa. En testing no se consulta. --sin-padron lo saltea.',
      ]),
    ),
    '',
    section(
      'Si ya está guardado',
      compactList([
        'En una terminal muestra lo guardado y lo nuevo, y pregunta si lo actualizás con todo, con los datos que elijas o lo dejás.',
        'Con --json o sin terminal no pregunta: CLIENT_ALREADY_EXISTS. Para cambiarlo, arcli clientes editar.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli clientes agregar --cuit 30-54668997-9 --alias acme',
        'arcli clientes agregar --dni 30123456 --nombre "Juan Pérez" --ir-cf --email juan@example.com',
        'arcli clientes agregar --nombre "Globex Corp." --alias globex --pais-destino "Estados Unidos" --id-impositivo 98-7654321',
        'arcli clientes agregar --cuit 30-54668997-9 --alias acme --concepto servicios --alicuota 21',
      ]),
    ),
    '',
  ].join('\n');
}

export function createClientsEditHelp(): string {
  return [
    '',
    section(
      'Cómo cambia',
      compactList([
        'Solo lo que pases. --email reemplaza la lista entera; --sin-<dato> lo vacía.',
        '--padron vuelve a traer del padrón razón social, condición de IVA y domicilio, y pisa lo guardado. Si el padrón falla, no cambia nada.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli clientes editar acme --telefono "11 4444-5555"',
        'arcli clientes editar 30-54668997-9 --email compras@example.com --email pagos@example.com',
        'arcli clientes editar acme --sin-notas',
        'arcli clientes editar acme --moneda DOL --sin-alicuota',
        'arcli clientes editar acme --padron --produccion',
      ]),
    ),
    '',
  ].join('\n');
}

export function createClientsRemoveHelp(): string {
  return [
    '',
    section(
      'Qué pasa',
      compactList([
        'Se vacían sus datos y deja de aparecer. Lo emitido no cambia.',
        'Las copias diarias de esta computadora lo guardan hasta 7 días.',
        'En una terminal pregunta antes; sin terminal o con --json, hace falta --confirmar.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList(['arcli clientes eliminar acme', 'arcli clientes eliminar acme --confirmar --json']),
    ),
    '',
  ].join('\n');
}
