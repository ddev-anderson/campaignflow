export const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => {
    setTimeout(resolve, ms);
  });

/**
 * Executa `check` periodicamente até retornar um valor truthy ou estourar o timeout.
 * Útil para aguardar o processamento assíncrono do worker em testes de integração.
 */
export async function waitFor<T>(
  description: string,
  check: () => Promise<T | null | undefined | false>,
  timeoutMs = 15000,
  intervalMs = 100,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  let lastError: unknown;

  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) {
        return result;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }

  const suffix =
    lastError instanceof Error
      ? `: ${lastError.message}`
      : lastError !== undefined
        ? `: ${String(lastError)}`
        : '';

  throw new Error(`Timed out waiting for ${description}${suffix}`);
}
