import type { ChatMessage, GroupChatReadCursor } from './schemas.js';

export type OptimisticDeliveryState = 'sending' | 'sent' | 'failed';

export interface ClientChatMessage extends ChatMessage {
  clientTempId?: string;
  deliveryState?: OptimisticDeliveryState;
}

export interface MessageReceiptSummary {
  status: 'sending' | 'failed' | 'sent' | 'read';
  readers: GroupChatReadCursor[];
}

/**
 * Resolves outgoing message delivery & read receipt status (`sending` -> `sent` -> `read`)
 * by comparing non-sender read cursors against message timestamp/ID.
 */
export function resolveMessageDeliveryStatus(
  message: Pick<ClientChatMessage, 'id' | 'senderId' | 'createdAt' | 'deliveryState'>,
  readCursors: readonly GroupChatReadCursor[],
  currentUserId: string | null | undefined,
  messagesById?: ReadonlyMap<string, Pick<ChatMessage, 'id' | 'createdAt'>>,
): MessageReceiptSummary {
  if (message.deliveryState === 'sending') {
    return { status: 'sending', readers: [] };
  }
  if (message.deliveryState === 'failed') {
    return { status: 'failed', readers: [] };
  }

  const msgMs = Date.parse(message.createdAt);
  const readers: GroupChatReadCursor[] = [];

  for (const cursor of readCursors) {
    if (!cursor.lastReadMessageId) continue;
    if (cursor.userId === message.senderId) continue;
    if (currentUserId && cursor.userId === currentUserId) continue;

    if (cursor.lastReadMessageId === message.id) {
      readers.push(cursor);
      continue;
    }

    const cursorMsg = messagesById?.get(cursor.lastReadMessageId);
    const cursorMs = Date.parse(cursorMsg?.createdAt ?? cursor.lastReadAt);
    if (Number.isFinite(msgMs) && Number.isFinite(cursorMs) && cursorMs >= msgMs) {
      readers.push(cursor);
    }
  }

  if (readers.length > 0) {
    return { status: 'read', readers };
  }
  return { status: 'sent', readers: [] };
}

/**
 * Upserts a single member's read cursor into a list sorted most-recent-first without shrinking existing cursors.
 */
export function mergeChatReadCursor(
  existing: readonly GroupChatReadCursor[],
  incoming: GroupChatReadCursor,
): GroupChatReadCursor[] {
  const next = existing.filter((c) => c.userId !== incoming.userId);
  next.unshift(incoming);
  return next;
}
