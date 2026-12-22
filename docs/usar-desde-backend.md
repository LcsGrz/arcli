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

- **Verificá antes de reintentar:** `EMISSION_UNCERTAIN`, `OUTPUT_WRITE_ERROR`, un stdout que no es un JSON completo, o un exit code distinto de `0`, `1` y `2`. El comprobante puede estar emitido.
- **Reintentá igual, más tarde:** `TRANSIENT_ERROR`, `ARCA_LAST_VOUCHER_ERROR` (salvo un punto de venta no habilitado) y `UNEXPECTED_ERROR` de red. No se emitió nada. Si preferís no perder los datos, con `--dejar-pendiente` el comprobante queda guardado en esa computadora y su id va en `detalles.pendiente` ([detalle](input-output.md#dejar-pendiente-al-emitir)): con ese id no lo vuelvas a cargar, o lo facturarías dos veces cuando se emita el pendiente.
- **Corregí antes:** `INPUT_VALIDATION_ERROR`, `CONFIGURATION_ERROR`, `CERTIFICATE_*` y los `*_NOT_AUTHORIZED`. No se emitió nada; si habla del certificado, no se arregla reintentando.

No le pongas al proceso un timeout corto: ARCLI ya tiene los suyos (30 segundos por consulta, 60 el login en WSAA, 120 la emisión y 30 más para consultar el número si la respuesta no fue clara). Si igual lo cortás, mandale `SIGTERM`: con un comprobante ya enviado, ARCLI espera la respuesta de ARCA antes de salir ([cortar mientras se emite](input-output.md#cortar-mientras-se-emite)). Si lo matás de otra forma, tratalo como una emisión sin confirmar.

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

ARCLI no lo frena: **poné un candado en tu sistema**, con la clave CUIT + punto de venta, que tome cada emisión y la verificación que la sigue. Puede ser un `flock` sobre un archivo, un lock de tu base de datos o una cola con un solo trabajador por punto de venta. Cuenta todo lo que emita con ese CUIT y punto de venta: también el asistente o ARCLI en otra computadora. Lo que no emite (`--previsualizar`, `--revisar`, `ultimos`, `consultar`) no necesita el candado.

## Verificar antes de reintentar

Con `EMISSION_UNCERTAIN`, ARCA pudo autorizar el comprobante y perderse la respuesta: reintentar a ciegas lo duplicaría. ARCLI ya consultó ese número una vez: si era tu comprobante, no sale este error sino el resultado de siempre, con su CAE y un aviso en `avisos`. El error trae en `detalles` el `numero` que se le pidió a ARCA, el `puntoVenta`, el `tipoArca`, el `entorno` y, si quedó guardado en esa computadora, el id `pendiente` ([detalle](input-output.md#emisión-sin-confirmar)), y `sugerencia` trae el comando para verificarlo:

```bash
ARCLI_CONFIG_DIR=/srv/arcli/20123456786 arcli consultar fc 42 --pv 3 --testing --json
```

- **Si lo encuentra (exit `0`),** compará su receptor y su total con los que mandaste ([campos de `consultar`](input-output.md#comprobantes-emitidos-ultimos-y-consultar)). Si coinciden, ya está emitido: usá su `cae` y no lo repitas. Si son de otro, otro programa usó ese número y el tuyo no salió con él.
- **Si da `VOUCHER_NOT_FOUND`,** ARCA no lo tiene: reintentá.
- **Si da cualquier otro error,** todavía no se sabe: repetí la consulta, no la emisión.

La Factura E y sus notas se verifican igual y, si hay que reintentar, van con el mismo `--numero` e `--id-solicitud` que traen `detalles` y `sugerencia` (sin `--id-solicitud` si `causa` dice que ARCA contestó con otro comprobante o con uno que ya había autorizado). En un lote cortado, el error es `BATCH_EMISSION_ERROR`, con el que hay que verificar en `detalles.sinConfirmar` ([lotes](input-output.md#validación-y-errores-del-lote)).

**Si `detalles` trae `cae`,** esta vez no se mandó nada: una venta igual (tipo, punto de venta, receptor, total y moneda) había quedado sin confirmar y ya está emitida, con ese número y ese CAE. Si es la misma, guardá esos datos y no la repitas. Si es otra venta (el mismo cliente compró dos veces lo mismo), corré el comando de nuevo: no vuelve a frenar por esa. Para saberlo, guardá en tu sistema qué venta quedó sin confirmar y su `pendiente`: es el mismo id que vuelve acá. En un lote no se manda ninguno y van en `detalles.ventasIguales` ([detalle](input-output.md#una-venta-igual-que-ya-está-emitida)).

## Ejemplos

Los tres hacen lo mismo: escriben el comprobante en un archivo temporal, toman el candado del CUIT y punto de venta, corren `arcli` y, con `EMISSION_UNCERTAIN`, verifican con `ultimos` antes de devolver. Buscan solo por número, porque con el candado nadie más lo usa: si en ese punto de venta también factura algo que no toma el candado, sumá la comparación de receptor y total. Si una venta igual ya estaba emitida (`detalles.cae`), cortan con ese error, que trae su número y su CAE: decidí vos si es la misma. Tal como están, previsualizan en testing: para emitir, cambiá `MODO` a `--emitir`, y para producción, `ENTORNO`. Buscan la config en `/srv/arcli/<CUIT>`; para probarlos en otra carpeta, `ARCLI_CARPETAS` (es de los ejemplos, no de ARCLI).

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
            d = error["detalles"]
            codigo, lista, _ = arcli(carpeta, "ultimos", atajo, "--pv", str(d["puntoVenta"]), "--cantidad", "5")
            if codigo != 0:
                raise RuntimeError("No se sabe si se emitió: repetí la consulta, no la emisión.")
            emitido = next((c for c in lista["comprobantes"] if c["numero"] == d["numero"]), None)
            if emitido:
                return emitido  # ya estaba emitido: tiene su cae
            raise RuntimeError("No se emitió: se puede reintentar.")
        if error:
            raise RuntimeError(f"{error['codigo']}: {error['error']}")
        raise RuntimeError(f"Salida incompleta (exit {codigo}): verificá con `arcli ultimos` antes de reintentar.")


if __name__ == "__main__":
    factura = {
        "concepto": "servicios",
        "ivaReceptor": "consumidor-final",
        "montoTotal": 15000,
        "puntoVenta": 3,
        "tipoDocumento": "consumidor-final",
    }
    resultado = facturar("20123456786", "fc", factura)
    print(resultado["estado"] if "estado" in resultado else "emitido", resultado["cae"])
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
            $d = $error['detalles'];
            [$codigo, $lista] = arcli($carpeta, ['ultimos', $atajo, '--pv', (string) $d['puntoVenta'], '--cantidad', '5']);
            if ($codigo !== 0) {
                throw new RuntimeException('No se sabe si se emitió: repetí la consulta, no la emisión.');
            }
            foreach ($lista['comprobantes'] as $emitido) {
                if ($emitido['numero'] === $d['numero']) {
                    return $emitido; // ya estaba emitido: tiene su cae
                }
            }
            throw new RuntimeException('No se emitió: se puede reintentar.');
        }
        if ($error) {
            throw new RuntimeException("{$error['codigo']}: {$error['error']}");
        }
        throw new RuntimeException("Salida incompleta (exit $codigo): verificá con `arcli ultimos` antes de reintentar.");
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
echo ($resultado['estado'] ?? 'emitido') . ' ' . var_export($resultado['cae'], true) . PHP_EOL;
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
    const d = error.detalles;
    const pv = String(d.puntoVenta);
    const [codigoLista, lista] = await arcli(carpeta, ['ultimos', atajo, '--pv', pv, '--cantidad', '5']);
    if (codigoLista !== 0) throw new Error('No se sabe si se emitió: repetí la consulta, no la emisión.');
    const emitido = lista.comprobantes.find((c) => c.numero === d.numero);
    if (emitido) return emitido; // ya estaba emitido: tiene su cae
    throw new Error('No se emitió: se puede reintentar.');
  }
  if (error) throw new Error(`${error.codigo}: ${error.error}`);
  throw new Error(`Salida incompleta (exit ${codigo}): verificá con \`arcli ultimos\` antes de reintentar.`);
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
console.log(resultado.estado ?? 'emitido', resultado.cae);
```

Guardalo como `facturar.mjs` y corrélo con `node facturar.mjs`. Para más de un comprobante por proceso o lotes, ver [Lotes, JSON y automatización](lotes-y-json.md). Si lo maneja un asistente de IA en lugar de tu código, ver [Automatizar con IA](automatizar-con-ia.md).
