export const MESSAGE_QUEUE_NAME = 'messages';
export const SEND_MESSAGE_JOB_NAME = 'send-message';

export interface SendMessageJobData {
  messageId: string;
}

/**
 * Job ID determinístico por mensagem: permite reenfileirar de forma segura
 * (o BullMQ ignora um job duplicado enquanto o anterior existir na fila).
 */
export function buildMessageJobId(messageId: string): string {
  return `message-${messageId}`;
}
