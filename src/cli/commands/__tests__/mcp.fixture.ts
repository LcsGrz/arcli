import { Client, type ClientCapabilities, type ElicitResult } from '@modelcontextprotocol/client';
import { InMemoryTransport } from '@modelcontextprotocol/server';
import { serveStdio } from '@modelcontextprotocol/server/stdio';
import { afterEach, expect, vi } from 'vitest';

import { issuerEnvironment, selectIssuer } from '../../config-service';
import { createMcpServer } from '../../mcp/mcp-server';

import { arca, run } from './pendientes.fixture';

/**
 * Un programa de IA en memoria, con el cliente de MCP de verdad, conectado al servidor de `arcli mcp`. Cada comando corre el
 * programa entero en este proceso (pendientes.fixture.ts).
 */

/** La revisión nueva del protocolo y las de antes. */
export const ERAS = ['auto', 'legacy'] as const;
export type Era = (typeof ERAS)[number];
/** Lo que contesta la persona en el cuadro. */
export type Reply = () => ElicitResult | Promise<ElicitResult>;

export const YES: Reply = () => ({ action: 'accept', content: { confirmar: true } });
/** Con los dos botones, sin casilla. */
export const ACCEPT: Reply = () => ({ action: 'accept' });
/** El programa donde van solo los dos botones. */
export const CLAUDE_CODE = 'claude-code';

interface Form {
  /** Lo que dice la casilla del sí; sin casilla, `undefined`. */
  readonly accept: string | undefined;
  readonly message: string;
}

let client: Client | undefined;
let forms: Form[] = [];
let commands: string[][] = [];
let beforeRun: ((args: readonly string[]) => Promise<unknown> | void) | undefined;

/** Los cuadros que se vieron. */
export const shownForms = () => forms;
export const shownMessages = () => forms.map(({ message }) => message);
/** Lo que muestra Claude Code de cada uno: los tres primeros renglones. */
export const shownHeads = () => shownMessages().map((message) => message.split('\n').slice(0, 3));
/** Los comandos que corrió el servidor. */
export const ranCommands = () => commands;
/** Algo que pasa justo antes de que el servidor corra un comando. */
export const onRun = (action: typeof beforeRun) => void (beforeRun = action);

/** Se conecta y contesta los cuadros con `reply`; sin `reply`, no los muestra. */
export async function connect(
  reply: Reply | undefined,
  era: Era = 'auto',
  { capabilities, name = 'prueba' }: { readonly capabilities?: ClientCapabilities; readonly name?: string } = {},
) {
  const [near, far] = InMemoryTransport.createLinkedPair();

  // Como `serveMcp`: el CUIT en uso queda elegido al empezar, y cada comando recibe el suyo en sus variables.
  selectIssuer(undefined);
  issuerEnvironment();
  serveStdio(
    () =>
      createMcpServer(async (args, signal, environment) => {
        signal.throwIfAborted();
        commands.push([...args]);
        await beforeRun?.(args);
        vi.stubEnv('ARCLI_EMISOR', environment.ARCLI_EMISOR);

        return run(...args).finally(() => vi.stubEnv('ARCLI_EMISOR', undefined));
      }),
    { transport: far },
  );
  client = new Client(
    { name, version: '1.0.0' },
    { capabilities: capabilities ?? (reply ? { elicitation: { form: {} } } : {}), versionNegotiation: { mode: era } },
  );

  if (reply) {
    client.setRequestHandler('elicitation/create', async ({ params }) => {
      const { properties } = (params as { requestedSchema: { properties: { confirmar?: { title?: string } } } })
        .requestedSchema;

      forms.push({ accept: properties.confirmar?.title, message: params.message });

      return reply();
    });
  }

  await client.connect(near);
  expect(client.getProtocolEra()).toBe(era === 'auto' ? 'modern' : 'legacy');

  return client;
}

export async function ask(name: string, input: Record<string, unknown>) {
  const { content, isError } = await client!.callTool({ arguments: input, name });
  const [block] = content;
  const text = block?.type === 'text' ? block.text : '';

  return { data: JSON.parse(text) as Record<string, unknown>, isError: isError === true, text };
}

/** Las herramientas que ve el programa de IA. */
export async function tools() {
  const { tools: listed } = await client!.listTools();

  return listed.map(({ annotations, inputSchema, name }) => ({
    fields: Object.keys(inputSchema.properties ?? {}),
    name,
    readOnly: annotations?.readOnlyHint,
  }));
}

/** Un pedido como va por el cable, para repetir uno o contestar un cuadro sin que se haya mostrado. */
export async function rawCall(name: string, input: object, extra: object = {}) {
  const { content, requestState, resultType } = (await client!.request(
    { method: 'tools/call', params: { arguments: input, name, ...extra } } as never,
    { allowInputRequired: true } as never,
  )) as unknown as { content?: Array<{ text: string }>; requestState?: string; resultType?: string };

  return { requestState, resultType, text: content?.[0]?.text ?? '' };
}

/** Desde ahora, la cotización oficial del dólar. */
export const dollarAt = (rate: number) =>
  arca().respond((operation) =>
    operation === 'FEParamGetCotizacion'
      ? {
          cuerpo: `<soap:Envelope xmlns:soap="http://schemas.xmlsoap.org/soap/envelope/"><soap:Body><FEParamGetCotizacionResponse xmlns="http://ar.gov.afip.dif.FEV1/"><FEParamGetCotizacionResult><ResultGet><MonId>DOL</MonId><MonCotiz>${rate}</MonCotiz><FchCotiz>20261117</FchCotiz></ResultGet></FEParamGetCotizacionResult></FEParamGetCotizacionResponse></soap:Body></soap:Envelope>`,
          estado: 200,
        }
      : undefined,
  );

/** Registra el cierre de la conexión después de cada test. */
export function useMcpClient(): void {
  afterEach(async () => {
    await client?.close();
    client = undefined;
    forms = [];
    commands = [];
    beforeRun = undefined;
  });
}
