[← Volver a la documentación](../README.md)

# Asistente

ARCLI sin nada más abre un asistente que te pregunta paso a paso. Es para quien factura de vez en cuando y no quiere acordarse de flags.

![El asistente emitiendo una Factura C en testing: comprobante, receptor, monto, vista previa y CAE](../assets/demo/interactivo.gif)

## Cómo se abre

Con doble clic en el ícono de ARCLI del escritorio, o escribiendo en la terminal:

```bash
arcli
```

## Qué podés hacer

| Opción del menú           | Para qué                                                                    |
| ------------------------- | --------------------------------------------------------------------------- |
| Emitir factura            | A, B, C, FCE o E: [¿qué comprobante me toca?](../comprobantes/README.md)    |
| Emitir recibo             | [Recibo A, B o C](../comprobantes/README.md)                                |
| Notas de crédito y débito | Elegís la factura de una lista                                              |
| Repetir un comprobante    | Mismo receptor y monto, con fecha de hoy                                    |
| Cargar un archivo         | Uno o varios comprobantes desde un JSON                                     |
| Consultas                 | Tus comprobantes y cuánto facturaste, importar de ARCA, Libro IVA y más     |
| Clientes                  | Tu agenda de [clientes](../clientes.md): buscar, agregar, editar y eliminar |
| Configuración             | Guiada, certificados, cuentas bancarias, datos locales y acceso directo     |

Al facturar, **Cliente guardado** carga los datos de uno de tu agenda sin volver a escribirlos, con lo que casi siempre le facturás (sus [valores habituales](../clientes.md#agregar)) ya cargado y fácil de cambiar antes de emitir. Después de emitir a alguien nuevo, el asistente te ofrece guardarlo.

## Lo que se suele buscar

- **Cuánto facturé:** Consultas → Comprobantes de un período. Muestra el total y lo podés exportar a Excel.
- **Lo que facturé en la web de ARCA:** Consultas → Mis comprobantes → **+ Importar de ARCA…** (solo en producción). Te explica cómo bajar el archivo ([paso a paso](../consultas.md#importar-lo-que-facturaste-en-la-web-de-arca)).
- **El PDF de uno ya emitido:** Consultas → Mis comprobantes, elegilo y contestá que sí al PDF.
- **Se cortó internet al emitir:** no lo cargues de nuevo. Si arriba del menú dice **comprobantes pendientes**, entrá ahí ([qué pasa en cada caso](../mental-model.md#si-se-corta-internet-o-arca-no-contesta)).

## Cómo te movés

| Tecla    | Qué hace                                                         |
| -------- | ---------------------------------------------------------------- |
| ↑ ↓      | Elegir una opción                                                |
| Enter    | Confirmar                                                        |
| Espacio  | Marcar los opcionales                                            |
| Esc      | Volver al paso anterior; si tu terminal no lo manda, escribí `<` |
| Ctrl + C | Cancelar y volver al menú; en el menú, salir                     |

## Antes de emitir

Siempre ves la vista previa y el **comando equivalente** (salvo con `asistente.comandoEquivalente` en no): copialo y la próxima vez lo hacés en una línea. Nada se emite hasta que confirmás, y en producción la pregunta lo dice. Si algo no está bien, **No, editar datos** te deja cambiar solo lo que marcás y vuelve a la vista previa.

<details>
<summary>Ver cómo es consultar comprobantes</summary>

![Consultar los últimos comprobantes y el detalle de uno desde el asistente](../assets/demo/consultar.gif)

</details>

Cada pantalla del asistente, paso por paso, en la [guía completa del modo interactivo](../modo-interactivo.md).
