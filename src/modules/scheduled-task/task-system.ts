/**
 * Lo que hace falta del sistema operativo para dejar una tarea. El de verdad está en `services/process/task-system.ts`;
 * los tests usan uno falso (`src/testing/fake-task-system.ts`).
 */
export interface TaskSystem {
  /** `XDG_CONFIG_HOME`, si está definida. */
  readonly configHome?: string;
  readonly home: string;
  readonly platform: NodeJS.Platform;
  /** El número de usuario; en Windows no hay. */
  readonly userId?: number;
  exists(path: string): boolean;
  pause(ms: number): Promise<void>;
  /** El contenido, o `undefined` si no está. */
  read(path: string): string | undefined;
  /** Si no está, nada. */
  remove(path: string): void;
  /** Corre un programa y espera. `status` es `null` si no se pudo correr. */
  run(
    command: string,
    args: readonly string[],
  ): {
    readonly status: number | null;
    readonly stderr: string;
    readonly stdout: string;
  };
  /** La ruta de un programa de Windows, dentro de su carpeta. */
  windowsProgram(...path: readonly string[]): string;
  /** Solo para el usuario. Crea la carpeta si falta. */
  write(path: string, content: string): void;
}
