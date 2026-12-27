import { compactList, section } from './help-format';

/* La ayuda de `arcli pendientes`, `pendientes reintentar` y `pendientes descartar`. */

export function createPendingsHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Ver los comprobantes que se enviaron a ARCA sin una respuesta clara: pueden estar emitidos, así que no los repitas sin revisarlos.',
        'Solo mira lo guardado en esta computadora: no consulta ARCA ni usa el certificado.',
        'Uno que se está enviando ahora aparece recién a los 5 minutos, si no hubo respuesta.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli pendientes',
        'arcli pendientes --produccion',
        'arcli pendientes --json',
        'arcli pendientes reintentar',
        'arcli pendientes descartar 1a2b3c4d',
        'arcli pendientes --exportar pendientes.xlsx',
      ]),
    ),
    '',
  ].join('\n');
}

export function createDiscardPendingsHelp(): string {
  return [
    '',
    section(
      'Qué pasa',
      compactList([
        'Primero consulta en ARCA el número de cada uno, con tu certificado. Uno que nunca se envió no se consulta.',
        'Si ya está emitido, no se descarta: se guarda en esta computadora con su CAE y sale de los pendientes.',
        'Si no está, o en su número hay otro comprobante, te lo muestra y pregunta antes de descartarlo.',
        'Si se envió hace menos de 5 minutos o ARCA no contesta, no se descarta.',
        'Sin terminal o con --json, hace falta --confirmar. Con --confirmar, uno que recién ahora puede estar emitido queda para revisar.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli pendientes descartar 1a2b3c4d',
        'arcli pendientes descartar 1a2b3c4d 5e6f7a8b --produccion',
        'arcli pendientes descartar 1a2b3c4d --confirmar --json',
      ]),
    ),
    '',
  ].join('\n');
}

export function createRetryPendingsHelp(): string {
  return [
    '',
    section(
      'Qué pasa',
      compactList([
        'Primero consulta en ARCA el número de cada uno que ya se había enviado. Si está emitido, se guarda con su CAE y no se manda.',
        'Después muestra los que va a emitir, con el total, y pregunta una sola vez para todos.',
        'Sin ids van los que quedaron sin confirmar o sin enviar. Los que hay que revisar, porque ARCA los rechazó o puede tenerlos, van solo si nombrás su id.',
        'Si ARCA ya no acepta la fecha de alguno, pregunta con cuál emitirlo. Con --fecha no pregunta, y sin terminal ese queda pendiente.',
        'Sin terminal o con --json, hace falta --emitir: sin él solo consulta y dice qué emitiría, aunque tengas `emitir` en la config.',
        'No genera el PDF, no manda ningún email ni guarda el cliente: el PDF se genera después con `arcli pdf generar`, y se manda con `arcli email enviar`.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli pendientes reintentar',
        'arcli pendientes reintentar 1a2b3c4d --produccion',
        'arcli pendientes reintentar --emitir --fecha hoy --json',
        'arcli pendientes reintentar 1a2b3c4d --es-otra-venta',
      ]),
    ),
    '',
  ].join('\n');
}
