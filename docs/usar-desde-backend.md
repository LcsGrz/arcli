[← Documentación](README.md)

# Usar ARCLI desde tu backend

Tu sistema (en Python, PHP, Node o lo que sea) puede facturar corriendo `arcli` como un proceso más: le pasa el comprobante en un archivo JSON y lee la respuesta en JSON. No hace falta un SDK ni un servidor aparte. Esta guía cuenta cómo llamarlo, qué leer de cada salida y las dos reglas que evitan un comprobante duplicado: **una emisión a la vez por CUIT y punto de venta**, y **verificar en ARCA antes de reintentar**.

El contrato completo (cada clave de entrada y de salida, cada código de error) está en [Entrada y salida](input-output.md). Acá van los enlaces a cada parte en lugar de copiarla.

## Cómo se llama

Escribí el comprobante en un archivo y pasalo con `--cargar`:

```json
{
  "concepto": "servicios",
  "ivaReceptor": "consumidor-final",
  "montoTotal": 15000,
  "puntoVenta": 3,
  "tipoDocumento": "consumidor-final"
}
```

```bash
ARCLI_CONFIG_DIR=/srv/arcli/20123456786 arcli fc --cargar factura.json --testing --previsualizar --json
```

- **Siempre con `--json`, el entorno y el modo.** El entorno es `--testing` o `--produccion`, y el modo, `--previsualizar` o `--emitir`. Así el resultado no depende de lo que diga la config, y sin terminal ARCLI no pregunta nada ([detalle](cli-reference.md#emisión-en-producción)).
- **Primero `--previsualizar`.** Arma la solicitud y la valida sin pedir número ni CAE. Con `--emitir`, el comprobante sale en ARCA; en producción tiene validez fiscal y solo se compensa con una nota de crédito.
- **Un archivo con un objeto es un comprobante.** Con un array es un lote: la salida es un array y los errores cambian ([lotes](input-output.md#formato-de-input-batch)). Para un backend, un comprobante por proceso es lo más simple de conciliar.
- **Para revisar sin emitir**, `--revisar` corre la misma validación que antes de emitir y nunca emite ([detalle](input-output.md#revisar-sin-emitir)).

Las claves del JSON son las de [Formato de input](input-output.md#formato-de-input-objeto). La Factura E (`fe`) tiene las suyas ([E](input-output.md#factura-de-exportación-e)).

## Qué leer de cada salida

| Salida    | Qué trae                                                                                                                                                                                                                                                                                     |
| --------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| stdout    | Solo el JSON del resultado ([campos](input-output.md#caso-simple)). Sale con un comprobante aprobado, observado, rechazado o en vista previa                                                                                                                                                 |
| stderr    | El error en JSON, con `codigo`, `error`, `sugerencia` y `detalles` ([formato](input-output.md#formato-de-errores)). Antes puede haber avisos en texto, como el del [certificado por vencer](input-output.md#aviso-del-certificado) o uno de [guardado local](input-output.md#guardado-local) |
| Exit code | Cómo terminó el comando (abajo)                                                                                                                                                                                                                                                              |

- **Un stderr con texto no es un error.** Los avisos salen también con exit code `0`. El error, si lo hay, es el último bloque de stderr y empieza con una línea que es solo `{`.
- **Se emitió si y solo si** `previsualizacion` es `false` y `cae` no es `null`, aunque `estado` sea `observado` o haya `errores`. Guardá `cae`, `numero`, `puntoVenta` y `tipoArca`.
- **No leas la salida humana:** puede cambiar. El JSON no cambia sin aviso ([estabilidad](input-output.md#estabilidad-del-contrato)).

## Exit codes

| Código | Qué pasó                                                                                   | Qué hacer                                                                     |
| ------ | ------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------- |
| `0`    | Aprobado, observado (con CAE) o vista previa                                               | Leé stdout                                                                    |
| `2`    | ARCA rechazó el comprobante: el resultado sale igual por stdout, con `estado: "rechazado"` | Corregí según `errores` y `sugerencias`; con los mismos datos vuelve a fallar |
| `1`    | Error del comando: el JSON va en stderr. Con `--revisar`, algún comprobante con errores    | Según `codigo` (abajo)                                                        |
| Otro   | El proceso terminó por una señal (`130`, `143` en la shell) o lo mataste                   | Verificá antes de reintentar                                                  |

El detalle de cada caso está en [Formato de errores](input-output.md#formato-de-errores) y la lista de códigos, en [Códigos de error](input-output.md#códigos-de-error). Para decidir si reintentar alcanza con esto:

- **Verificá antes de reintentar:** `EMISSION_UNCERTAIN`, `OUTPUT_WRITE_ERROR`, un stdout que no es un JSON completo, o un exit code distinto de `0`, `1` y `2`. El comprobante puede estar emitido ([cómo](#verificar-antes-de-reintentar)).
- **Reintentá igual, más tarde:** `TRANSIENT_ERROR`, `ARCA_LAST_VOUCHER_ERROR` (salvo un punto de venta no habilitado), `CANCELLED` y `UNEXPECTED_ERROR` de red. No se emitió nada. Para que ARCLI guarde el comprobante y no tengas que cargarlo de nuevo, usá [`--dejar-pendiente`](#si-arca-no-contesta-dejarlo-pendiente).
- **Corregí antes:** `INPUT_VALIDATION_ERROR`, `CONFIGURATION_ERROR`, `CERTIFICATE_*` y los `*_NOT_AUTHORIZED`. No se emitió nada; si habla del certificado, no se arregla reintentando.

No le pongas al proceso un timeout corto: ARCLI ya tiene los suyos (30 segundos por consulta, 60 el login en WSAA, 120 la emisión y 30 más para consultar el número si la respuesta no fue clara). Con `--json`, el CAE sale recién después de mandar el email: si lo pedís, sumá unos 2 minutos por comprobante, que es lo que ARCLI espera a un servidor que no contesta. Si igual lo cortás, mandale `SIGTERM`: con un comprobante ya enviado, ARCLI espera la respuesta de ARCA antes de salir ([cortar mientras se emite](input-output.md#cortar-mientras-se-emite)). Si lo matás de otra forma, tratalo como una emisión sin confirmar.

## Una carpeta de config por CUIT

ARCLI guarda la config, los certificados con su clave privada, los tickets de WSAA y los [datos locales](configuration.md#datos-locales) en una carpeta. En un backend, fijala siempre con [`ARCLI_CONFIG_DIR`](configuration.md#variables-de-entorno): si no, depende del usuario con que corre el proceso. Si facturás para varios CUIT, una carpeta por CUIT:

```bash
export ARCLI_CONFIG_DIR=/srv/arcli/20123456786
arcli config establecer cuit 20123456786
arcli config establecer puntoVenta 3
arcli config revisar
```

El certificado de cada CUIT se carga en su carpeta como en [Configuración](configuration.md#certificados) o con [`arcli certificado`](configuration.md#certificados-con-arcli-certificado). La carpeta tiene la clave privada: que la lea solo el usuario del proceso. Después, cada llamada lleva la variable de su CUIT, como en los ejemplos de abajo.

## Una emisión a la vez por CUIT y punto de venta

Al emitir, ARCLI le pide a ARCA el último número de ese tipo de comprobante y punto de venta, y manda el siguiente. Si dos procesos emiten a la vez con el mismo CUIT y punto de venta, los dos piden el mismo número: ARCA rechaza uno (código `10016`, [rechazos por código](troubleshooting.md#rechazos-de-arca-por-código)) y, si además uno queda sin confirmar, el número que trae su error puede ser el comprobante del otro.

ARCLI no lo frena: **poné un candado en tu sistema**, con la clave CUIT + punto de venta, que tome cada emisión y la verificación que la sigue. Puede ser un `flock` sobre un archivo, un lock de tu base de datos o una cola con un solo trabajador por punto de venta. Cuenta todo lo que emita con ese CUIT y punto de venta: también `arcli pendientes reintentar`, el asistente o ARCLI en otra computadora. Lo que no emite (`--previsualizar`, `--revisar`, `ultimos`, `consultar`) no necesita el candado.

## Verificar antes de reintentar

Con `EMISSION_UNCERTAIN`, ARCA pudo autorizar el comprobante y perderse la respuesta: cargarlo de nuevo a ciegas lo duplicaría. ARCLI ya consultó ese número una vez (hasta 30 segundos más): si era tu comprobante, no sale este error sino el resultado de siempre, con su CAE y un aviso en `avisos`. Si sale el error, seguí según lo que traiga `detalles` ([formato](input-output.md#emisión-sin-confirmar)).

**Con `detalles.pendiente`, que es lo normal,** el comprobante quedó guardado en esa computadora. Reintentá ese id, no el archivo (`sugerencia` trae el mismo comando, sin `--emitir`):

```bash
ARCLI_CONFIG_DIR=/srv/arcli/20123456786 arcli pendientes reintentar 3f0c1f5e-7a52-4c1b-9d55-0b8f4f1f2a10 --emitir --testing --json
```

ARCLI consulta el número en ARCA. Si ya está emitido, no lo manda y te da su CAE. Si no existe, lo emite con el mismo número, que ARCA no autoriza dos veces. Leé `resultados[0]` ([formato](input-output.md#comprobantes-pendientes-pendientes)):

- **`resultado` es `emitido` o `ya-emitido`:** está emitido. Guardá su `cae`; el resto de los datos va en `comprobante`, que en un `ya-emitido` puede ser `null`.
- **`sin-emitir`:** sigue pendiente. Con `motivo` `arca-no-contesta` o `sin-confirmar`, repetí el mismo comando más tarde. Con otro, como `rechazado`, `fecha` o `dudoso`, lo tiene que mirar una persona: `mensaje` dice qué pasó.

Sin `--emitir` solo consulta: si no está emitido, contesta `falta-emitir` y no manda nada. Mientras siga pendiente, no cargues la misma venta de nuevo.

**Sin `detalles.pendiente`** (no se pudo guardar), consultá el `numero` con el comando que trae `sugerencia`:

```bash
ARCLI_CONFIG_DIR=/srv/arcli/20123456786 arcli consultar fc 42 --pv 3 --testing --json
```

- **Si lo encuentra (exit `0`),** compará su receptor y su total con los que mandaste ([campos de `consultar`](input-output.md#comprobantes-emitidos-ultimos-y-consultar)). Si coinciden, ya está emitido: usá su `cae` y no lo repitas. Si son de otro, otro programa usó ese número y el tuyo no salió con él.
- **Si da `VOUCHER_NOT_FOUND`,** ARCA todavía no lo tiene, y eso no asegura que no salió: el pedido puede llegar tarde. Para no emitirlo dos veces:
  1. Esperá 5 minutos con el candado tomado, sin emitir nada más en ese punto de venta, y consultalo de nuevo.
  2. Si sigue sin estar, cargalo de nuevo y mirá con qué `numero` sale. Si es el mismo, quedó uno solo: ARCA no autoriza dos con el mismo número.
  3. Si sale con uno más alto, consultá el número anterior. Si es la misma venta, quedó dos veces: anulá una con una nota de crédito.
- **La Factura E y sus notas** no necesitan esa espera: cargalas con el mismo `--numero` e `--id-solicitud` que traen `detalles` y `sugerencia` (sin `--id-solicitud` si `causa` dice que ARCA contestó con otro comprobante o con uno que ya había autorizado).
- **Si da cualquier otro error,** todavía no se sabe: repetí la consulta, no la emisión.

**Si no tenés ni el error** (mataste el proceso o la salida quedó cortada), esperá 5 minutos y mirá `arcli pendientes --json`: si está ahí, reintentá su id. Si no está, buscalo entre los emitidos con `arcli ultimos fc --pv 3 --json` antes de cargarlo de nuevo.

En un lote cortado, el error es `BATCH_EMISSION_ERROR`: el que hay que verificar va en `detalles.sinConfirmar`, y su id, en `detalles.pendiente` ([lotes](input-output.md#validación-y-errores-del-lote)).

### Si una venta igual ya estaba emitida

**Si `detalles` trae `cae`,** esta vez no se mandó nada: una venta igual (tipo, punto de venta, receptor, total y moneda) había quedado sin confirmar y ya está emitida, con ese número y ese CAE. Si es la misma, guardá esos datos y no la repitas. Si es otra venta (el mismo cliente compró dos veces lo mismo), corré el comando de nuevo: no vuelve a frenar por esa. Para saberlo, guardá en tu sistema qué venta quedó sin confirmar y su `pendiente`: es el mismo id que vuelve acá. En un lote no se manda ninguno y van en `detalles.ventasIguales` ([detalle](input-output.md#una-venta-igual-que-ya-está-emitida)).

### Si ARCA no contesta: dejarlo pendiente

Con `--dejar-pendiente`, si ARCA no contesta antes de mandar el comprobante, ARCLI lo guarda en esa computadora y el error trae su id en `detalles.pendiente`:

```bash
ARCLI_CONFIG_DIR=/srv/arcli/20123456786 arcli fc --cargar factura.json --testing --emitir --dejar-pendiente --json
```

**No es un simulacro:** si ARCA contesta, ese comando emite el comprobante. Solo queda pendiente si ARCA no contesta. Con el id, emitilo más tarde con `arcli pendientes reintentar <id> --emitir`, como arriba, y no lo vuelvas a cargar: lo facturarías dos veces. Si no trae `pendiente`, no se guardó ([detalle](input-output.md#dejar-pendiente-al-emitir)).

## Ejemplos

Los tres hacen lo mismo: escriben el comprobante en un archivo temporal, toman el candado del CUIT y punto de venta, corren `arcli` y, con `EMISSION_UNCERTAIN`, reintentan el pendiente antes de devolver. Si no se pudo resolver, cortan con el id: guardalo y reintentá ese id, no la venta. Si una venta igual ya estaba emitida (`detalles.cae`), cortan con ese error, que trae su número y su CAE: decidí vos si es la misma. Tal como están, previsualizan en testing: para emitir, cambiá `MODO` a `--emitir`, y para producción, `ENTORNO`. Buscan la config en `/srv/arcli/<CUIT>`; para probarlos en otra carpeta, `ARCLI_CARPETAS` (es de los ejemplos, no de ARCLI).

En Windows, el ejecutable que instala npm es `arcli.cmd`, y Python no tiene `fcntl`: usá un candado de tu base de datos.

### Python

```python
import fcntl, json, os, subprocess, tempfile

CARPETAS = os.environ.get("ARCLI_CARPETAS", "/srv/arcli")  # una carpeta de config por CUIT
ENTORNO = "--testing"  # "--produccion"
MODO = "--previsualizar"  # "--emitir" para emitir de verdad


def leer_json(texto):
    try:
        return json.loads(texto)
    except ValueError:
        return None


def arcli(carpeta, *args):
    """Corre arcli con --json. Devuelve el exit code, el resultado (stdout) y el error (stderr)."""
    env = {**os.environ, "ARCLI_CONFIG_DIR": carpeta}
    p = subprocess.run(["arcli", *args, ENTORNO, "--json"], env=env, capture_output=True, text=True)
    inicio = p.stderr.rfind("\n{")  # antes del error puede haber avisos en texto
    return p.returncode, leer_json(p.stdout), leer_json(p.stderr[inicio:]) if inicio >= 0 else None


def facturar(cuit, atajo, comprobante):
    carpeta = os.path.join(CARPETAS, cuit)
    with open(os.path.join(carpeta, f"emision-pv{comprobante['puntoVenta']}.lock"), "w") as candado:
        fcntl.flock(candado, fcntl.LOCK_EX)  # una emisión a la vez por CUIT y punto de venta
        with tempfile.NamedTemporaryFile("w", suffix=".json", delete=False) as archivo:
            json.dump(comprobante, archivo)
        try:
            codigo, resultado, error = arcli(carpeta, atajo, "--cargar", archivo.name, MODO)
        finally:
            os.unlink(archivo.name)

        if codigo in (0, 2) and resultado:
            return resultado  # 2: rechazado, con los motivos en "errores"
        if error and error["codigo"] == "EMISSION_UNCERTAIN" and "cae" not in error["detalles"]:
            pendiente = error["detalles"].get("pendiente")
            if not pendiente:
                raise RuntimeError(f"No se sabe si se emitió. {error['sugerencia']}")
            # si ya está emitido, no lo manda; si no, lo emite con el mismo número
            _, reintento, _ = arcli(carpeta, "pendientes", "reintentar", pendiente, "--emitir")
            r = reintento["resultados"][0] if reintento else None
            if r and r["resultado"] in ("emitido", "ya-emitido"):
                return r["comprobante"] or {"estado": r["resultado"], "cae": r["cae"]}
            motivo = r["mensaje"] if r else "no se pudo reintentar."
            raise RuntimeError(f"Sigue pendiente ({pendiente}), no lo cargues de nuevo: {motivo}")
        if error:
            raise RuntimeError(f"{error['codigo']}: {error['error']}")
        raise RuntimeError(f"Salida incompleta (exit {codigo}): verificá con `arcli pendientes` y `arcli ultimos`.")


if __name__ == "__main__":
    factura = {
        "concepto": "servicios",
        "ivaReceptor": "consumidor-final",
        "montoTotal": 15000,
        "puntoVenta": 3,
        "tipoDocumento": "consumidor-final",
    }
    resultado = facturar("20123456786", "fc", factura)
    print(resultado["estado"], resultado["cae"])
```

### PHP

```php
<?php
$CARPETAS = getenv('ARCLI_CARPETAS') ?: '/srv/arcli'; // una carpeta de config por CUIT
const ENTORNO = '--testing'; // '--produccion'
const MODO = '--previsualizar'; // '--emitir' para emitir de verdad

// Corre arcli con --json. Devuelve el exit code, el resultado (stdout) y el error (stderr).
function arcli(string $carpeta, array $args): array
{
    $env = array_merge(getenv(), ['ARCLI_CONFIG_DIR' => $carpeta]);
    $p = proc_open(['arcli', ...$args, ENTORNO, '--json'], [1 => ['pipe', 'w'], 2 => ['pipe', 'w']], $pipes, null, $env);
    $stdout = stream_get_contents($pipes[1]);
    $stderr = stream_get_contents($pipes[2]);
    $codigo = proc_close($p);
    $inicio = strrpos($stderr, "\n{"); // antes del error puede haber avisos en texto
    return [$codigo, json_decode($stdout, true), $inicio === false ? null : json_decode(substr($stderr, $inicio), true)];
}

function facturar(string $cuit, string $atajo, array $comprobante): array
{
    global $CARPETAS;
    $carpeta = "$CARPETAS/$cuit";
    $candado = fopen("$carpeta/emision-pv{$comprobante['puntoVenta']}.lock", 'c');
    flock($candado, LOCK_EX); // una emisión a la vez por CUIT y punto de venta
    try {
        $archivo = tempnam(sys_get_temp_dir(), 'arcli');
        file_put_contents($archivo, json_encode($comprobante));
        try {
            [$codigo, $resultado, $error] = arcli($carpeta, [$atajo, '--cargar', $archivo, MODO]);
        } finally {
            unlink($archivo);
        }

        if (in_array($codigo, [0, 2], true) && $resultado) {
            return $resultado; // 2: rechazado, con los motivos en "errores"
        }
        if (($error['codigo'] ?? null) === 'EMISSION_UNCERTAIN' && !isset($error['detalles']['cae'])) {
            $pendiente = $error['detalles']['pendiente'] ?? null;
            if (!$pendiente) {
                throw new RuntimeException("No se sabe si se emitió. {$error['sugerencia']}");
            }
            // si ya está emitido, no lo manda; si no, lo emite con el mismo número
            [, $reintento] = arcli($carpeta, ['pendientes', 'reintentar', $pendiente, '--emitir']);
            $r = $reintento['resultados'][0] ?? null;
            if (in_array($r['resultado'] ?? null, ['emitido', 'ya-emitido'], true)) {
                return $r['comprobante'] ?? ['estado' => $r['resultado'], 'cae' => $r['cae']];
            }
            $motivo = $r['mensaje'] ?? 'no se pudo reintentar.';
            throw new RuntimeException("Sigue pendiente ($pendiente), no lo cargues de nuevo: $motivo");
        }
        if ($error) {
            throw new RuntimeException("{$error['codigo']}: {$error['error']}");
        }
        throw new RuntimeException("Salida incompleta (exit $codigo): verificá con `arcli pendientes` y `arcli ultimos`.");
    } finally {
        flock($candado, LOCK_UN);
        fclose($candado);
    }
}

$factura = [
    'concepto' => 'servicios',
    'ivaReceptor' => 'consumidor-final',
    'montoTotal' => 15000,
    'puntoVenta' => 3,
    'tipoDocumento' => 'consumidor-final',
];
$resultado = facturar('20123456786', 'fc', $factura);
echo $resultado['estado'] . ' ' . var_export($resultado['cae'], true) . PHP_EOL;
```

### Node

Este usa un candado en memoria: sirve con un solo proceso de Node. Con varios, usá uno compartido (tu base de datos o Redis).

```js
import { execFile } from 'node:child_process';
import { rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CARPETAS = process.env.ARCLI_CARPETAS ?? '/srv/arcli'; // una carpeta de config por CUIT
const ENTORNO = '--testing'; // '--produccion'
const MODO = '--previsualizar'; // '--emitir' para emitir de verdad

const leerJson = (texto) => {
  try {
    return JSON.parse(texto);
  } catch {
    return null;
  }
};

// Corre arcli con --json. Devuelve el exit code, el resultado (stdout) y el error (stderr).
const arcli = (carpeta, args) =>
  new Promise((resolve) => {
    const env = { ...process.env, ARCLI_CONFIG_DIR: carpeta };
    execFile('arcli', [...args, ENTORNO, '--json'], { env, maxBuffer: 10e6 }, (falla, stdout, stderr) => {
      const inicio = stderr.lastIndexOf('\n{'); // antes del error puede haber avisos en texto
      resolve([falla ? falla.code : 0, leerJson(stdout), inicio >= 0 ? leerJson(stderr.slice(inicio)) : null]);
    });
  });

// Una emisión a la vez por CUIT y punto de venta.
const candados = new Map();
const sinError = () => null;
function conCandado(clave, tarea) {
  const turno = (candados.get(clave) ?? Promise.resolve()).then(tarea);
  candados.set(clave, turno.then(sinError, sinError)); // el siguiente espera aunque este falle
  return turno;
}

async function emitirYVerificar(carpeta, atajo, comprobante) {
  const archivo = join(tmpdir(), `arcli-${process.pid}-${Date.now()}.json`);
  await writeFile(archivo, JSON.stringify(comprobante));
  const [codigo, resultado, error] = await arcli(carpeta, [atajo, '--cargar', archivo, MODO]).finally(() =>
    rm(archivo, { force: true }),
  );

  if ((codigo === 0 || codigo === 2) && resultado) return resultado; // 2: rechazado, con los motivos en "errores"
  if (error?.codigo === 'EMISSION_UNCERTAIN' && !error.detalles.cae) {
    const { pendiente } = error.detalles;
    if (!pendiente) throw new Error(`No se sabe si se emitió. ${error.sugerencia}`);
    // si ya está emitido, no lo manda; si no, lo emite con el mismo número
    const [, reintento] = await arcli(carpeta, ['pendientes', 'reintentar', pendiente, '--emitir']);
    const r = reintento?.resultados[0];
    if (['emitido', 'ya-emitido'].includes(r?.resultado)) {
      return r.comprobante ?? { estado: r.resultado, cae: r.cae };
    }
    const motivo = r?.mensaje ?? 'no se pudo reintentar.';
    throw new Error(`Sigue pendiente (${pendiente}), no lo cargues de nuevo: ${motivo}`);
  }
  if (error) throw new Error(`${error.codigo}: ${error.error}`);
  throw new Error(`Salida incompleta (exit ${codigo}): verificá con \`arcli pendientes\` y \`arcli ultimos\`.`);
}

export function facturar(cuit, atajo, comprobante) {
  const carpeta = join(CARPETAS, cuit);
  return conCandado(`${cuit}:${comprobante.puntoVenta}`, () => emitirYVerificar(carpeta, atajo, comprobante));
}

const factura = {
  concepto: 'servicios',
  ivaReceptor: 'consumidor-final',
  montoTotal: 15000,
  puntoVenta: 3,
  tipoDocumento: 'consumidor-final',
};
const resultado = await facturar('20123456786', 'fc', factura);
console.log(resultado.estado, resultado.cae);
```

Guardalo como `facturar.mjs` y corrélo con `node facturar.mjs`. Para más de un comprobante por proceso o lotes, ver [Lotes, JSON y automatización](lotes-y-json.md). Si lo maneja un asistente de IA en lugar de tu código, ver [Automatizar con IA](automatizar-con-ia.md).
