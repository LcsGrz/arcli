import { errorText } from '../../lib/files/file-error';
import { validateConfigValue } from '../../modules/config/config.service';
import type { ConfigPublicKey } from '../../modules/config/config-key-table';
import { nodeLocalFiles } from '../../services/files/local-files';

/** Para una pregunta: lo mismo que valida `config establecer`, con su error. */
export function validateConfigKey(key: ConfigPublicKey, value: string): string | true {
  try {
    validateConfigValue(key, value, nodeLocalFiles);

    return true;
  } catch (error) {
    return errorText(error);
  }
}
