# Usar el SDK en un servidor

El SDK corre en cualquier lugar con Node 22.22.1 o posterior. Lo que cambia entre plataformas es dónde quedan dos cosas:

- **Los tickets de ARCA.** Duran 12 horas, y ARCA no da otro enseguida: en testing hay que esperar unos 10 minutos. Si se pierden al reiniciar, mientras tanto no se puede entrar: el error es `TICKET_EN_USO`.
- **Las ventas de la [cola](../README.md#emitir-sin-duplicar-y-reintentar).** Son las que evitan emitir dos veces.

| Dónde corre                                     | Qué usar                             |
| ----------------------------------------------- | ------------------------------------ |
| Un servidor, una PC o un contenedor con volumen | `fileTickets` y `ventasEnArchivo`    |
| Serverless, o varias máquinas a la vez          | Una base de datos, como la que sigue |
| Runtime "edge", Cloudflare Workers, navegador   | No anda: necesita Node, con su HTTPS |

En serverless el disco se borra y cada pedido puede caer en otra máquina, así que los archivos no sirven.

## Guardar en Postgres

Dos tablas alcanzan:

```sql
CREATE TABLE arca_tickets (clave text PRIMARY KEY, ticket jsonb NOT NULL);
CREATE TABLE arca_ventas (orden bigserial, clave text PRIMARY KEY, texto text NOT NULL);
```

Con el paquete `pg`, en un archivo `arca.js`:

```js
import { Client, Pool } from 'pg';
import { crearArca } from '@arcli/sdk';

const connectionString = process.env.DATABASE_URL;
const pool = new Pool({ connectionString });

pool.on('error', (error) => console.error(error)); // sin esto, un corte de la base cierra el programa

const tickets = {
  guardar: async (clave, ticket) => {
    await pool.query(
      'INSERT INTO arca_tickets VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET ticket = excluded.ticket',
      [clave, ticket],
    );
  },
  leer: async (clave) => {
    const { rows } = await pool.query('SELECT ticket FROM arca_tickets WHERE clave = $1', [clave]);

    return rows[0]?.ticket;
  },
};

const ventas = {
  borrar: async (clave) => {
    await pool.query('DELETE FROM arca_ventas WHERE clave = $1', [clave]);
  },
  // El turno va en una conexión aparte: si el programa se corta, Postgres la cierra y queda libre.
  exclusivo: async (tarea) => {
    const turno = new Client({ connectionString });

    turno.on('error', (error) => console.error(error));
    await turno.connect();

    try {
      await turno.query('BEGIN');
      await turno.query("SET LOCAL lock_timeout = '30s'");
      await turno.query("SELECT pg_advisory_xact_lock(hashtext('arca_ventas'))");

      return await tarea();
    } finally {
      await turno.end();
    }
  },
  guardar: async (clave, texto) => {
    await pool.query(
      'INSERT INTO arca_ventas (clave, texto) VALUES ($1, $2) ON CONFLICT (clave) DO UPDATE SET texto = excluded.texto',
      [clave, texto],
    );
  },
  leer: async (clave) => {
    const { rows } = await pool.query('SELECT texto FROM arca_ventas WHERE clave = $1', [clave]);

    return rows[0]?.texto;
  },
  listar: async () => (await pool.query('SELECT clave, texto FROM arca_ventas ORDER BY orden')).rows,
};

/** Los PEM ocupan varios renglones: en la variable van en base64. */
const pem = (nombre) => Buffer.from(process.env[nombre], 'base64').toString('utf8');

export const arca = crearArca({
  certificado: pem('ARCA_CERTIFICADO'),
  clave: pem('ARCA_CLAVE'),
  cuit: process.env.ARCA_CUIT,
  entorno: 'testing',
  tickets,
});
export const cola = arca.cola(ventas);
```

- `guardar` usa otra conexión que `exclusivo` a propósito: lo guardado tiene que quedar aunque la tarea falle.
- Con esas tablas se entra a ARCA como tu CUIT y se ven los datos de tus clientes. Que las lea solo tu servidor.
- Con otra base de datos es lo mismo. Lo único que no puede faltar es que `exclusivo` deje pasar de a uno, también entre máquinas.

## Next.js

En `app/api/facturas/route.js`:

```js
import { cola } from '../../../arca.js';

export const maxDuration = 120; // en segundos, si tu plan lo permite: ARCA a veces tarda

export async function POST(request) {
  const { pedido, precio } = await request.json();
  const resultado = await cola.emitir(`pedido-${pedido}`, {
    letra: 'B',
    puntoVenta: 4,
    preciosConIva: true,
    items: [{ precio, iva: 21 }],
  });

  if (resultado.estado === 'aprobado') return Response.json({ cae: resultado.cae, numero: resultado.numero });
  if (resultado.estado === 'rechazado') return Response.json({ motivos: resultado.motivos }, { status: 422 });

  return Response.json({ estado: resultado.estado }, { status: 202 }); // la resuelve `reintentar`
}
```

- Es un ejemplo: antes de emitir, controlá quién llama, y sacá el precio de tu base y no del navegador.
- No lleva `runtime = 'edge'`. El que viene, `nodejs`, es el que hace falta.
- Importá `arca.js` solo desde el servidor, y no le pongas `NEXT_PUBLIC_` a ninguna variable de ARCA.

## Reintentar en serverless

`reintentarCada` necesita un programa siempre abierto. En serverless, llamá a `reintentar` desde una tarea programada de tu plataforma, cada 10 minutos por ejemplo:

```js
const resultados = await cola.reintentar();

for (const [clave, { estado }] of resultados) console.log(clave, estado);
```

Si la plataforma corta la función en medio de una emisión, la venta queda guardada en duda: `reintentar`, o llamar a `emitir` con la misma clave, le pregunta a ARCA si salió antes de mandarla otra vez.
