import { resolve } from 'path';
import { MessageProvider } from './provider.types';

/**
 * Carrega o fakeProvider.js exatamente como fornecido no desafio, sem
 * transpilação. O caminho é relativo ao diretório de trabalho (raiz do projeto
 * e /app no container).
 */
export function loadFakeProvider(
  providerPath: string = resolve(process.cwd(), 'fakeProvider.js'),
): MessageProvider {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const loaded = require(providerPath) as Partial<MessageProvider>;

  if (!loaded || typeof loaded.sendMessage !== 'function') {
    throw new Error(`Provider at ${providerPath} must export a sendMessage function`);
  }

  return {
    sendMessage: loaded.sendMessage.bind(loaded),
  };
}
