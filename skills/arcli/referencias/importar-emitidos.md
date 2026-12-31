# Importar lo que se facturó en la web de ARCA

Para que ARCLI cuente también lo que no se hizo con ARCLI. Guarda en la computadora: no emite nada. Guía con más detalle: <https://arcli.com.ar/mas/consultas/>.

Un paso por mensaje. En la web de ARCA los clics los hace la persona.

1. **Desde cuándo.** Preguntá desde qué fecha facturó por fuera. Para el tope del monotributo, mirá `periodo` en `arcli resumen --produccion --json`. Cada archivo cubre hasta 365 días: si es más, se baja un archivo por tramo.
2. **Entrar.** Que entre a arca.gob.ar con su clave fiscal y abra **Mis Comprobantes**. Si le pregunta a quién representa, elige su CUIT (o el de quien factura).
3. **Bajar.** Que entre a **Emitidos**, elija el período y baje el **CSV**.
4. **El archivo.** Si bajó un ZIP, hay que descomprimirlo (doble clic): sirve el CSV de adentro, sin abrirlo ni guardarlo desde Excel. Pedile dónde quedó.
5. **Mostrar qué haría.** Esto no guarda nada:

   ```bash
   arcli comprobantes importar emitidos.csv --produccion --json
   ```

   Contale `periodo`, cuántos son `nuevos`, cuántos se completan (`completados`), cuántos ya estaban (`iguales`), los `noImportados` con su `motivo` y los `avisos`. Preguntá si los guardás.

6. **Guardar,** solo con su sí:

   ```bash
   arcli comprobantes importar emitidos.csv --confirmar --produccion --json
   ```

   Con las herramientas, los pasos 5 y 6 son `importar_comprobantes` con la ruta completa: ella lo confirma en el cuadro.

7. **Lo que quedó afuera.** Los `noImportados` que traen `comando` se piden a ARCA con ese comando (solo consulta). Los demás, contáselos.
8. **Más archivos.** Si faltan tramos, repetí desde el paso 3. Repetir días no duplica nada.
9. **Comprobar.**

   ```bash
   arcli comprobantes --periodo 2026 --produccion --json
   ```

   Contale cuántos hay y el total. Si `completo` es `false`, decí qué falta (`faltantes`) y seguí con el `comando` de cada uno. Que no le quede otro punto de venta o sistema sin importar lo sabe solo ella: preguntáselo.

Los que le hicieron a ella (**Recibidos**) se bajan y se importan igual, y no suman en lo facturado.

Si el error dice que el archivo es de otro CUIT, no se importó nada: revisá con ella qué CUIT eligió en ARCA.
