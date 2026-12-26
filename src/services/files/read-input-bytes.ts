import { InputValidationError } from '../../lib/errors/app-error';
import { describeFileError } from '../../lib/files/file-error';

import { nodeLocalFiles } from './local-files';

/** Un archivo que indica quien usa el CLI, ya sin las comillas ni los escapes de lo arrastrado. */
export function readInputBytes(path: string): Uint8Array {
  try {
    return nodeLocalFiles.readBytes(path);
  } catch (error) {
    const described = describeFileError(error);

    throw described ? new InputValidationError(described.message, undefined, described.suggestion, error) : error;
  }
}
