import { MCP_GUIDE_URL } from '../lib/links';
import { uiSymbol } from '../ui';

import { compactList, section } from './help-format';

/*
 * La ayuda de los comandos sueltos: storybook, ejemplos, padrón, revisar, monotributo, libro de IVA, comprobantes de un período, datos,
 * completado y consultas de comprobantes.
 */

export function createStorybookHelp(): string {
  return [
    '',
    section(
      'Escenas disponibles',
      [
        '  - arcli storybook',
        '  - arcli storybook --completo',
        '  - arcli storybook bordes',
        '  - arcli storybook certificados',
        '  - arcli storybook clientes',
        '  - arcli storybook colores',
        '  - arcli storybook componentes',
        '  - arcli storybook comprobantes',
        '  - arcli storybook configuracion',
        '  - arcli storybook consultas',
        '  - arcli storybook datos',
        '  - arcli storybook errores',
        '  - arcli storybook exportacion',
        '  - arcli storybook iconos',
        '  - arcli storybook json',
      ].join('\n'),
    ),
    '',
    section(
      'Cómo se recorre',
      [
        // Las flechas del tema, como en la línea de teclas de la vista: en ARCLI_ASCII, `<>`.
        `  - En una terminal, sin escena, se ve una por vez: ${uiSymbol('keysSide')} pasan de una a otra,`,
        '    y q o esc salen. Una más alta que la terminal sale entera: se recorre',
        '    con la rueda o la barra de la terminal.',
        '  - Con `--completo`, o si la salida va a un archivo o un pipe, van todas seguidas.',
      ].join('\n'),
    ),
    '',
    section(
      'Cuándo usarlo',
      [
        '  - Revisar la UI del CLI sin pegarle a ARCA.',
        '  - Probar escenas visuales mientras ajustás paneles, colores o contratos JSON.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createSpreadsheetHelp(): string {
  return [
    '',
    section(
      'Cómo se usa',
      compactList([
        'Crear la planilla: arcli planilla facturas.csv',
        'Abrila con Excel, Numbers o Google Sheets, completá una fila por factura y guardala en CSV.',
        'Cargarla: arcli fc --cargar facturas.csv (con fa o fb, facturas A o B). Ves cada una antes de emitir.',
        'Solo revisarla, sin emitir: arcli fc --cargar facturas.csv --revisar',
      ]),
    ),
    '',
    section(
      'Detalles',
      compactList([
        'En Cliente va un CUIT, un DNI, el alias de un cliente guardado o "consumidor final".',
        'Completá Monto o, con un ítem guardado, Ítem y Cantidad. El resto es opcional.',
        'Si una fila tiene un error, dice cuál es la fila y la columna, y no se emite ninguna.',
        'No pisa un archivo que ya existe, salvo con --reemplazar.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createExamplesHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Mostrar ejemplos seguros y listos para copiar de todos los comprobantes soportados.',
        '  - Comparar la forma larga y la forma corta del mismo comando.',
        '  - Ver rápido qué cambia entre una variante mínima y una completa.',
      ].join('\n'),
    ),
    '',
    section(
      'Cómo leer la salida',
      [
        '  - Mínima: datos esenciales del comprobante.',
        '  - Completa: más campos explicitados para el mismo flujo.',
        '  - Larga: comando largo y flags descriptivos.',
        '  - Corta: atajos y alias prácticos.',
      ].join('\n'),
    ),
    '',
    section(
      'Seguridad',
      [
        '  - Todos los ejemplos usan --previsualizar para evitar emisiones reales por error.',
        '  - Si querés emitir, reemplazá --previsualizar por --emitir.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createFceObligationHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Saber si a un receptor le corresponde factura común o Factura de Crédito Electrónica (FCE).',
        '  - ARCA informa si está obligado a recibir FCE y desde qué monto.',
      ].join('\n'),
    ),
    '',
    section(
      'Ejemplos',
      ['  - arcli fce obligado 30546689979', '  - arcli fce obligado 30546689979 --fecha 15/10 --json'].join('\n'),
    ),
    '',
    section(
      'Requisitos',
      [
        '  - El certificado tiene que estar autorizado para el servicio wsfecred en ARCA.',
        '  - Para chequearlo en cada factura: arcli config establecer verificarFce true',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createFceStatusHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Saber si el comprador recibió, aceptó o rechazó las FCE que emitiste, y hasta cuándo puede contestar.',
        'Con --recibidas, ver las que te hicieron a vos: primero las que vencen antes.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli fce estado',
        'arcli fce estado --recibidas',
        'arcli fce estado --desde 1/12/2026 --hasta 31/12/2026 --estado rechazado',
        'arcli fce estado --cuit 30546689979 --json',
      ]),
    ),
    '',
    section(
      'Detalles',
      compactList([
        'Sin --desde, las de los últimos 90 días.',
        'Solo consulta: aceptar o rechazar se hace en la web de ARCA.',
        'El certificado tiene que estar autorizado para el servicio wsfecred en ARCA.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createPadronHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      [
        '  - Ver razón social, domicilio fiscal, condición IVA, impuestos y actividad de un CUIT.',
        '  - Al facturar con --cuit, ARCLI usa el mismo dato para completar el IVA receptor si no pasás --ir.',
      ].join('\n'),
    ),
    '',
    section('Ejemplos', ['  - arcli padron 20201797064', '  - arcli padron 20201797064 --json'].join('\n')),
    '',
    section(
      'Requisitos',
      [
        '  - El certificado tiene que estar autorizado para el servicio ws_sr_constancia_inscripcion en ARCA.',
        '  - Para no consultarlo al facturar: arcli config establecer consultarPadron false',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createVoucherCheckHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Saber si un comprobante que recibiste existe en ARCA y coincide con lo que te entregaron.',
        'Con los datos del comprobante, o con --qr y la dirección que trae su QR.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli constatar fa 3-1234 --emisor 30709965812 -f 10/11/2026 -m 12.100 --cae 76463926585341 --cuit 20111111112',
        'arcli constatar fb 00003-00001234 --emisor 30709965812 -f 10/11 -m "1.500,50" --cae 76463926585341',
        'arcli constatar --qr "https://www.arca.gob.ar/fe/qr/?p=…" --json',
      ]),
    ),
    '',
    section(
      'Detalles',
      compactList([
        'El tipo es el atajo (fa, fb, fc, nca, fcea…) o el código de ARCA: también se constatan los que ARCLI no emite, como el tique factura A (81). La A sujeta a retención va con 51.',
        'En clase A (también la A con leyenda) y en FCE (A, B y C) va --cuit con el CUIT del receptor. En B y C comunes, el documento del receptor solo si el importe supera $ 10.000.000.',
        'El importe coincide aunque difiera hasta $ 1 o un 0,01 %: ARCA tiene ese margen.',
        'Constatado: exit 0. No constatado (no existe o no coincide): exit 2, con el motivo de ARCA. Un error: exit 1.',
        'Lo que el tipo necesita (el receptor, una fecha desde 2013) se pide antes, también con --qr: si el QR no lo trae, constatá con los datos.',
        'Solo consulta: no emite ni modifica nada.',
      ]),
    ),
    '',
    section(
      'Requisitos',
      compactList([
        'Autorizar wscdc: el certificado tiene que estar autorizado para el servicio wscdc en ARCA, igual que wsfe.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createIssuersHelp(): string {
  return [
    '',
    section(
      'Cómo funciona',
      compactList([
        'Cada CUIT tiene su configuración, sus certificados, sus comprobantes, sus clientes y sus ítems.',
        'El que está en uso es con el que facturás. `usar` lo cambia; lo que ya está abierto sigue con el anterior.',
        'Para un solo comando, `--emisor <alias|CUIT>`; para una terminal, la variable ARCLI_EMISOR.',
        '`alias` le pone o le cambia el nombre corto a un CUIT; con `--sin-alias`, se lo saca.',
        '`agregar --copiar-de` trae los clientes y los ítems de otro. Es una copia: después cada uno cambia los suyos.',
        '`eliminar` pregunta si conservar los datos. Sin terminal o con --json hay que decirlo con un flag.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli emisores',
        'arcli emisores agregar 30709965812 --alias estudio',
        'arcli emisores alias 20111111112 personal',
        'arcli emisores agregar 20333333334 --copiar-de estudio',
        'arcli emisores ver estudio',
        'arcli emisores usar estudio',
        'arcli emisores eliminar estudio --conservar-datos',
      ]),
    ),
    '',
  ].join('\n');
}

export function createThemesHelp(): string {
  return [
    '',
    section(
      'Cómo funciona',
      compactList([
        'Un tema cambia los colores de los comandos y del asistente. `arcli`, el de siempre, usa los de tu terminal.',
        'ARCLI no pinta el fondo: un tema claro se lee mal en una terminal oscura, y al revés.',
        'Con NO_COLOR no hay colores, y --json no cambia con el tema.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList(['arcli temas', 'arcli temas probar dracula', 'arcli temas usar dracula', 'arcli temas usar arcli']),
    ),
    '',
  ].join('\n');
}

export function createMonotributoHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Ver las 11 categorías del monotributo (A a K): hasta cuánto podés facturar por año y cuánto pagás por mes.',
        'Si tu CUIT es monotributista, tu categoría sale marcada (la lee una vez del padrón con tu certificado).',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli monotributo',
        'arcli monotributo --categoria E',
        'arcli monotributo --completa',
        'arcli monotributo --actualizar',
        'arcli monotributo --json',
      ]),
    ),
    '',
    section(
      'De dónde sale',
      compactList([
        'De la página de categorías de ARCA, sin certificado. ARCLI la guarda y la vuelve a leer con --actualizar.',
        'Sin conexión, o si la página cambió, usa la guardada o la tabla incluida en ARCLI.',
        'ARCA actualiza las categorías en febrero y agosto.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createVatBookHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Armar los dos archivos de ventas del Libro IVA Digital de un mes (comprobantes y alícuotas) con lo que ARCLI tiene guardado, sin ir a ARCA.',
        'Se suben en el Portal IVA con "Importar archivos", eligiendo "Moneda Original del Comprobante".',
        'Si falta algún comprobante del mes, no escribe nada y dice qué comando lo trae.',
        'Si todo lo de un tipo y punto de venta es importado y no se sabe cuál fue el último, sale con un aviso.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli libro-iva',
        'arcli libro-iva --periodo 11/2026',
        'arcli libro-iva --periodo 2026-11 --carpeta ~/Documentos',
        'arcli libro-iva --periodo 11/2026 --reemplazar',
        'arcli libro-iva --json',
      ]),
    ),
    '',
    section(
      'Qué no hace',
      compactList([
        'Compras, comprobantes anulados, tributos ni el libro de los sujetos exentos. Los monotributistas no presentan el Libro IVA.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createMonthClosingHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Juntar en una carpeta todo lo de un mes para el contador: la lista de comprobantes, los PDF y, si sos responsable inscripto, el Libro IVA de ventas.',
        'Antes le pregunta a ARCA si falta algún comprobante. Si falta, arma lo que puede y dice cómo completarlo.',
        'No emite ni manda nada. Con `--email` abre un borrador en tu programa de correo, para que lo envíes vos.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli cierre',
        'arcli cierre --periodo 11/2026',
        'arcli cierre --periodo 11/2026 --carpeta ~/Documentos',
        'arcli cierre --email contador@ejemplo.com',
        'arcli cierre --periodo 11/2026 --reemplazar',
        'arcli cierre --todo-importado --json',
      ]),
    ),
    '',
    section(
      'Si lo repetís',
      compactList([
        'Pregunta si está guardado lo que no hiciste con ARCLI: sin eso no puede decir que está todo. En un script lo afirmás con `--todo-importado`.',
        'Hace solo lo que falta. Lo que ya está en la carpeta no se toca: para actualizarlo, sumá `--reemplazar`.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createSummaryHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Saber cuánto facturaste en los 12 meses que ARCA mira en la próxima recategorización del monotributo.',
        'Si se comprueba que no falta ningún comprobante, también el tope de tu categoría y cuánto te queda.',
        'Saber si facturaste más o menos que un año antes, tu mejor cliente y cuántos son nuevos.',
        'Es una función experimental: antes de decidir, compará el número con el del Portal Monotributo de ARCA.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli resumen',
        'arcli resumen --anterior',
        'arcli resumen --todo-importado',
        'arcli resumen --todo-importado --json',
        'arcli resumen --exportar resumen.xlsx',
      ]),
    ),
    '',
    section(
      'Detalles',
      compactList([
        'Los 12 meses van de enero a diciembre, o de julio a junio: los que cierran con el semestre en curso.',
        '--anterior muestra los que cerraron con el último semestre, que son los que cuentan al recategorizarte.',
        'Le pide a ARCA el último número de cada punto de venta y controla que no falte ninguno en esta computadora.',
        'También mira los de exportación. Lo que no emitiste con ARCLI en esta computadora no lo ve: te pregunta.',
        'En un script lo afirmás con --todo-importado, si ya está todo guardado. Lo que la importación dejó afuera no cuenta.',
        'Si falta algo o no se puede comprobar, el total es parcial, no hay tope y dice qué comando trae lo que falta.',
        'Las notas de crédito restan. En otra moneda, se suma en pesos con la cotización de cada comprobante.',
        'Con el tope, estima en qué mes lo pasarías al ritmo de los últimos meses completos. Hacen falta al menos 3.',
        'En testing nunca se puede comprobar.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createMcpHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Preguntarle a tu programa de IA, como Claude, cuánto facturaste, cómo venís con el monotributo o qué dice ARCA de un CUIT.',
        'Emitir un comprobante A, B o C conversando: antes ves la vista previa y la confirmás. Sin tu sí, no se emite.',
        'Importar el archivo de Mis Comprobantes, cargar clientes e ítems, cambiar precios y datos de la configuración: antes de guardar, ves qué cambia y lo confirmás.',
      ]),
    ),
    '',
    section(
      'Cómo se conecta',
      compactList([
        'Sirve para cualquier programa de IA que abra servidores MCP locales (stdio). Este comando no se usa a mano: lo abre ese programa. Por ejemplo, en Claude Code se conecta una vez, con:',
        'claude mcp add --scope user arcli -- arcli mcp',
        `Los demás programas: ${MCP_GUIDE_URL}`,
      ]),
    ),
    '',
    section(
      'Qué datos salen',
      compactList([
        'Lo que ARCLI contesta queda en la conversación: llega al servicio de IA que uses.',
        'Nunca salen el certificado, la clave, los tickets de ARCA, dónde están guardados ni tus cuentas bancarias.',
        'En las listas no va de quién es cada comprobante, salvo que lo pidas.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createPeriodVouchersHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Ver lo que emitiste en un día, una semana, un mes, un año o entre dos fechas, con cuántos son y el total de cada moneda.',
        'Exportarlo a Excel (.xlsx), a otra planilla (.csv) o a otro programa (.json).',
        'Con --recibidos, ver los que te hicieron otros. Van aparte y nunca suman en lo emitido.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli comprobantes',
        'arcli comprobantes --periodo semana',
        'arcli comprobantes fb --periodo 11/2026 --pv 3',
        'arcli comprobantes --desde 1/10/2026 --hasta 15/11/2026 --cliente acme',
        'arcli comprobantes --periodo 2026 --exportar 2026.xlsx',
        'arcli comprobantes --periodo ayer --json',
        'arcli comprobantes importar emitidos.csv',
        'arcli comprobantes --recibidos --periodo 11/2026',
      ]),
    ),
    '',
    section(
      'Detalles',
      compactList([
        'Lee lo guardado en esta computadora, sin ir a ARCA. Si pueden faltar números, avisa con el comando que los trae.',
        'Sin --pv entran todos los puntos de venta, no solo el de la config.',
        'La semana va de lunes a domingo.',
        'Las notas de crédito restan. Cada moneda se suma aparte, sin convertir a pesos.',
        '--recibidos muestra los que importaste de ARCA, en pesos. No dice si falta alguno y no va con --pv ni --cliente.',
        'No pisa un archivo que ya existe, salvo con --reemplazar.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createImportVouchersHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Tener en esta computadora todo lo que facturaste, también lo que hiciste desde la web de ARCA.',
        'En Mis Comprobantes de ARCA, entrá a Emitidos, elegí el período y bajá el CSV. Si baja un ZIP, descomprimilo.',
        'ARCA deja pedir hasta 365 días por archivo: para más, bajá otro. Repetir días no duplica nada.',
        'También los que te hicieron otros, con el CSV de Recibidos: van aparte y se ven con arcli comprobantes --recibidos.',
      ]),
    ),
    '',
    section(
      'Qué pasa',
      compactList([
        'Muestra cuántos son nuevos, cuántos se completan y cuáles no se importan, y pregunta antes de guardar.',
        'Lo que ya tenés guardado no cambia: solo se llena lo que faltaba. Importar dos veces el mismo archivo no cambia nada.',
        'El de emitidos no dice de quién es. Si ninguno está guardado, consulta uno en ARCA con tu certificado: si es de otro CUIT, no importa nada.',
        'El de recibidos trae tu CUIT: si alguno dice otro, no importa nada.',
        'Los emitidos en moneda extranjera no se importan: te da el comando para pedirlos a ARCA. Los recibidos, sí, con los pesos que trae el archivo.',
        'El archivo no trae todo. Para el PDF de un emitido importado hace falta el detalle, y para el Libro IVA también si los importes no cierran: `arcli consultar` lo pide a ARCA, que puede no tenerlo.',
        'Sin terminal o con --json, hace falta --confirmar: sin él muestra lo que haría y no guarda nada.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli comprobantes importar emitidos.csv',
        'arcli comprobantes importar emitidos.csv --produccion',
        'arcli comprobantes importar emitidos.csv --confirmar --json',
        'arcli comprobantes importar recibidos.csv',
      ]),
    ),
    '',
  ].join('\n');
}

export function createLocalDataHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Ver dónde guarda ARCLI tus comprobantes, clientes e ítems en esta computadora, cuánto ocupan y su última copia.',
        'Volver a una copia si la base se dañó o se perdió algo: la actual queda apartada, no se borra.',
      ]),
    ),
    '',
    section(
      'Ejemplos',
      compactList([
        'arcli datos',
        'arcli datos copias',
        'arcli datos copias --clientes',
        'arcli datos copias --recibidos',
        'arcli datos restaurar ultima',
        'arcli datos restaurar comprobantes-2026-11-26-120000.db --testing',
        'arcli datos restaurar ultima --reemplazar --json',
      ]),
    ),
    '',
    section(
      'Copias',
      compactList([
        'Una por día, la primera vez que ARCLI guarda algo, y otra antes de actualizar ARCLI. Quedan las últimas 7 diarias y 2 de antes de actualizar.',
        'La diaria se apaga con arcli config establecer copias no; la de antes de actualizar se hace igual.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createCompletionHelp(): string {
  return [
    '',
    section(
      'Para qué sirve',
      compactList([
        'Completar con Tab comandos, flags y valores: arcli f<Tab>, arcli fc --ir<Tab>, arcli config establecer <Tab>.',
        'La lista sale de la versión instalada: después de actualizar ARCLI no hay que reinstalar nada.',
      ]),
    ),
    '',
    section(
      'Uso',
      compactList([
        'Instalar: arcli completado instalar (usa el shell de $SHELL; o arcli completado instalar zsh)',
        'Ver si está instalado: arcli completado',
        'Desinstalar: arcli completado desinstalar',
        'Ver el script sin instalarlo: arcli completado zsh',
        'Después de instalar, abrí una terminal nueva.',
      ]),
    ),
    '',
  ].join('\n');
}

export function createPdfGenerateHelp(): string {
  return [
    '',
    section(
      'Ejemplos',
      [
        '  - arcli pdf generar fc 42                                  el PDF de la factura C número 42',
        '  - arcli pdf generar fa 42 --receptor-nombre "Cliente SA"   con el nombre que falta',
        '  - arcli pdf generar nca 7 --pv 4 --json                    de otro punto de venta, en JSON',
        '  - arcli pdf generar fe 12                                  el de la factura de exportación E número 12',
      ].join('\n'),
    ),
    '',
    section(
      'Detalles',
      [
        '  - No emite nada: es otra copia del PDF de un comprobante que ya tiene CAE.',
        '  - En producción usa primero lo guardado en esta computadora; lo que no está lo pide a ARCA y lo guarda.',
        '  - En A, B y C, ARCA no tiene la descripción ni el nombre y el domicilio del receptor: si faltan, avisa con qué opción pasarlos.',
        '  - Lo que pasás por opción va solo al PDF: no cambia lo guardado.',
        '  - El emisor sale como estaba al emitir, si quedó guardado; si no, de la config.',
        '  - En una terminal, si faltan datos del emisor, los pide y los guarda en la config.',
        '  - Si el archivo ya existe no lo pisa: el nuevo lleva -2.',
        '  - En la E (fe, nce y nde), ARCA puede cambiar por "¿" letras de los textos: si no están guardados, avisa cuáles revisar.',
        '  - Todavía no hace los que otro sistema emitió con CAEA o con otros tributos.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createVoucherQueryHelp(): string {
  return [
    '',
    section(
      'Ejemplos',
      [
        '  - arcli ultimos fb                  últimas 15 facturas B del punto de venta configurado',
        '  - arcli ultimos nca --cantidad 25   últimas 25 notas de crédito A',
        '  - arcli consultar fb 14             detalle de la factura B número 14',
        '  - arcli consultar fb 14 --json      lo mismo, en JSON',
        '  - arcli consultar fb 14 --arca      en ARCA, aunque esté guardado en esta computadora',
        '  - arcli ultimos fe --pv 4           últimas facturas de exportación E del punto de venta 4',
      ].join('\n'),
    ),
    '',
    section(
      'Detalles',
      [
        '  - El tipo es el atajo del comprobante: fa, fb, fc, nca, ndb, fcea, fe, nce, etc. La E se consulta en WSFEX.',
        '  - También va el código de ARCA: `arcli consultar 51 5` es la factura A sujeta a retención número 5.',
        '  - Sin --pv usa el punto de venta de la config.',
        '  - En producción usa primero lo guardado en esta computadora; lo que no está lo pide a ARCA y lo guarda.',
        '  - Con --arca, o en testing, va siempre a ARCA (y guarda lo que trae).',
        '  - No emite nada.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createEmailSendHelp(): string {
  return [
    '',
    section(
      'Ejemplos',
      [
        '  - arcli email enviar fc 42 --email ana@dominio.com                     la factura C número 42',
        '  - arcli email enviar fa 42 --email "ana@dominio.com,juan@dominio.com"  a los dos, en el mismo email',
        '  - arcli email enviar fe 12 --email ana@dominio.com --asunto "Va la {tipo} {numero}"',
        '  - arcli email enviar fc 42 --email ana@dominio.com --borrador          lo revisás y lo enviás vos',
      ].join('\n'),
    ),
    '',
    section(
      'Detalles',
      [
        '  - No emite nada: hace el PDF como `arcli pdf generar`, con las mismas opciones, y lo manda.',
        '  - El asunto y el cuerpo son los de siempre: los de `email.asunto` y `email.cuerpo` o, si no hay, los de ARCLI.',
        '  - Sale de verdad, también en testing, donde empieza con [PRUEBA].',
        '  - Con `--borrador`, o en una terminal sin el email configurado, ARCLI no lo manda: abre un borrador en tu programa de correo.',
        '  - El borrador lleva el PDF adjunto en una Mac con Mail; en lo demás, se adjunta a mano desde su carpeta.',
        '  - Las direcciones, el asunto y, para mandarlo, la configuración del email se controlan antes de buscar el comprobante.',
        '  - En una terminal, si al PDF le falta algo, lo muestra y pregunta antes de mandarlo.',
        '  - Si el email no sale, termina con error y dice dónde quedó el PDF.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createWhatsappHelp(): string {
  return [
    '',
    section(
      'Ejemplos',
      [
        '  - arcli whatsapp fc 42                                  al chat del cliente, con su teléfono guardado',
        '  - arcli whatsapp fa 42 --telefono "+54 9 11 4444-5555"  a ese número, solo esta vez',
        '  - arcli whatsapp fe 12 --json                           el enlace y el mensaje, sin abrir nada',
      ].join('\n'),
    ),
    '',
    section(
      'Detalles',
      [
        '  - ARCLI no envía nada: abre el chat con el mensaje escrito y copia el PDF. Vos lo pegás en el chat y lo enviás.',
        '  - No emite nada: hace el PDF como `arcli pdf generar`, con las mismas opciones.',
        '  - El teléfono es el de la ficha del cliente (`arcli clientes editar <cliente> --telefono <numero>`).',
        '  - En testing no se usa el de la ficha: el chat lo elegís vos, salvo con `--telefono`.',
        '  - Sin teléfono, o si no está claro qué número es, elegís el chat en WhatsApp.',
        '  - El texto se cambia con `arcli config establecer whatsapp.mensaje <texto>`; en testing lleva [PRUEBA].',
        '  - Sin terminal o con `--json` no abre ni copia nada.',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}

export function createEmailHelp(): string {
  return [
    '',
    section(
      'Ejemplos',
      [
        '  - arcli email                                        cómo está configurado y qué falta',
        '  - arcli email configurar                             paso a paso, para Gmail o tu proveedor',
        '  - arcli email probar                                 un email de prueba a tu casilla',
        '  - arcli email probar --email otro@dominio.com        a otra dirección',
        '  - arcli email enviar fc 42 --email ana@dominio.com   mandar la factura C número 42, ya emitida',
      ].join('\n'),
    ),
    '',
    section(
      'Detalles',
      [
        '  - La contraseña queda en un archivo que solo podés leer vos; la config guarda solo la ruta.',
        '  - Con Gmail va una contraseña de aplicación, no la de tu cuenta: `arcli email configurar` te dice cómo crearla.',
        '  - Siempre va cifrado y con el certificado del servidor verificado.',
        '  - Sin terminal, los datos se cargan con `arcli config establecer` (`email.servidor`, `email.usuario`, `email.claveArchivo`).',
      ].join('\n'),
    ),
    '',
  ].join('\n');
}
