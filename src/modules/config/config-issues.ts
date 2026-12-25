import type { ZodError } from 'zod';

import type { InputIssue } from '../../lib/errors/input-issue';
import { describeIssues } from '../../lib/json/zod-issues';

/** Los problemas de un valor o de un archivo de config: cada dato por su ruta en el archivo, salvo el CBU. */
export function describeConfigIssues(error: ZodError): InputIssue[] {
  return describeIssues(error, { labels: { cbu: 'CBU' } });
}
