import type {
  ChatMessage,
  ClientChatMessage,
  MessageAttachment,
  SoundEventId,
} from '@loved-ones/shared';
import {
  apiMarkGroupChatRead,
  apiSendChatMessage,
  apiUploadChatAttachment,
} from './api';

export const MAX_CHAT_ATTACHMENTS = 6;

export interface ChatSocketLike {
  connected?: boolean;
  emit: (
    event: string,
    payload: unknown,
    ack?: (response?: { ok?: boolean; message?: ChatMessage; error?: string }) => void,
  ) => unknown;
}

export interface ChatTransport {
  sendMessage: (
    groupId: string,
    payload: { content: string; attachmentIds?: string[] },
  ) => Promise<ChatMessage>;
  uploadAttachment: (
    groupId: string,
    file: File | Blob,
    meta?: { filename?: string; durationMs?: number },
  ) => Promise<MessageAttachment>;
  markRead: (groupId: string, lastReadMessageId: string) => Promise<void>;
}

export interface GroupChatDraftState {
  draftText: string;
  pendingAttachments: MessageAttachment[];
  uploadingCount: number;
  error: string | null;
}

export interface GroupChatUserIdentity {
  id: string;
  username: string;
  avatarUrl?: string | null;
}

export type SetChatMessages = (
  updater: (prev: ClientChatMessage[]) => ClientChatMessage[],
) => void;

const EMPTY_DRAFT: GroupChatDraftState = {
  draftText: '',
  pendingAttachments: [],
  uploadingCount: 0,
  error: null,
};

/**
 * Production ChatTransport adapter combining Socket.io low-latency acks
 * (when connected) with authenticated REST fallbacks.
 */
export function createWebChatTransport(deps: {
  getAccessToken: () => string | null;
  getSocket: () => ChatSocketLike | null;
}): ChatTransport {
  const requireToken = () => {
    const token = deps.getAccessToken();
    if (!token) {
      throw new Error('Authentication required');
    }
    return token;
  };

  return {
    async sendMessage(groupId, payload) {
      const socket = deps.getSocket();
      if (socket?.connected) {
        return new Promise<ChatMessage>((resolve, reject) => {
          socket.emit('chat:send', { groupId, ...payload }, (ack) => {
            if (ack?.ok && ack.message) {
              resolve(ack.message);
            } else {
              reject(new Error(ack?.error || 'Failed to send message'));
            }
          });
        });
      }
      return apiSendChatMessage(requireToken(), groupId, payload);
    },

    async uploadAttachment(groupId, file, meta) {
      return apiUploadChatAttachment(requireToken(), groupId, file, meta);
    },

    async markRead(groupId, lastReadMessageId) {
      const socket = deps.getSocket();
      if (socket?.connected) {
        socket.emit('chat:read', { groupId, lastReadMessageId });
        return;
      }
      await apiMarkGroupChatRead(requireToken(), groupId, lastReadMessageId);
    },
  };
}

export interface GroupChatControllerHooks {
  onSoundCue?: (cue: Extract<SoundEventId, 'chat_send' | 'action_error'>) => void;
}

/**
 * Deep module owning per-group chat drafts, attachment upload queues,
 * optimistic message dispatch, and read-cursor deduplication behind a narrow
 * ChatTransport seam.
 */
export class GroupChatController {
  private readonly drafts = new Map<string, GroupChatDraftState>();
  private readonly lastMarkedRead = new Map<string, string>();
  private readonly listeners = new Set<() => void>();

  constructor(
    private transport: ChatTransport,
    private hooks: GroupChatControllerHooks = {},
  ) {}

  setTransport(transport: ChatTransport): void {
    this.transport = transport;
  }

  setHooks(hooks: GroupChatControllerHooks): void {
    this.hooks = hooks;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  private emit(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }

  getDraft(groupId: string | null | undefined): GroupChatDraftState {
    if (!groupId) return EMPTY_DRAFT;
    return this.drafts.get(groupId) ?? EMPTY_DRAFT;
  }

  private updateDraft(
    groupId: string,
    updater: (prev: GroupChatDraftState) => GroupChatDraftState,
  ): void {
    const prev = this.drafts.get(groupId) ?? EMPTY_DRAFT;
    const next = updater(prev);
    this.drafts.set(groupId, next);
    this.emit();
  }

  setDraftText(groupId: string, draftText: string): void {
    this.updateDraft(groupId, (prev) => ({ ...prev, draftText }));
  }

  setError(groupId: string, error: string | null): void {
    this.updateDraft(groupId, (prev) => ({ ...prev, error }));
  }

  removePendingAttachment(groupId: string, attachmentId: string): void {
    this.updateDraft(groupId, (prev) => ({
      ...prev,
      pendingAttachments: prev.pendingAttachments.filter((a) => a.id !== attachmentId),
    }));
  }

  clearReadTracking(groupId?: string): void {
    if (groupId) {
      this.lastMarkedRead.delete(groupId);
    } else {
      this.lastMarkedRead.clear();
    }
  }

  reset(): void {
    this.drafts.clear();
    this.lastMarkedRead.clear();
    this.emit();
  }

  async uploadFiles(
    groupId: string,
    files: Iterable<File | Blob>,
    meta?: { filename?: string; durationMs?: number },
  ): Promise<MessageAttachment[]> {
    const list = Array.from(files);
    if (list.length === 0) return [];

    const current = this.getDraft(groupId);
    const remainingSlots = Math.max(0, MAX_CHAT_ATTACHMENTS - current.pendingAttachments.length);
    if (remainingSlots === 0) {
      this.setError(groupId, `Up to ${MAX_CHAT_ATTACHMENTS} attachments can be sent per message.`);
      return [];
    }

    const batch = list.slice(0, remainingSlots);
    this.updateDraft(groupId, (prev) => ({
      ...prev,
      error: null,
      uploadingCount: prev.uploadingCount + batch.length,
    }));

    const uploaded: MessageAttachment[] = [];
    try {
      for (const file of batch) {
        const att = await this.transport.uploadAttachment(groupId, file, meta);
        uploaded.push(att);
      }
      this.updateDraft(groupId, (prev) => ({
        ...prev,
        pendingAttachments: [...prev.pendingAttachments, ...uploaded].slice(0, MAX_CHAT_ATTACHMENTS),
      }));
      return uploaded;
    } catch (err) {
      this.setError(
        groupId,
        err instanceof Error ? err.message : 'Failed to upload attachment',
      );
      return uploaded;
    } finally {
      this.updateDraft(groupId, (prev) => ({
        ...prev,
        uploadingCount: Math.max(0, prev.uploadingCount - batch.length),
      }));
    }
  }

  async sendMessage(params: {
    groupId: string;
    sender: GroupChatUserIdentity;
    setMessages: SetChatMessages;
  }): Promise<boolean> {
    const { groupId, sender, setMessages } = params;
    const draft = this.getDraft(groupId);
    const trimmed = draft.draftText.trim();
    const sentAttachments = draft.pendingAttachments;
    const attachmentIds = sentAttachments.map((a) => a.id);

    if ((!trimmed && attachmentIds.length === 0) || draft.uploadingCount > 0) {
      return false;
    }

    const clientTempId = `temp-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    const optimistic: ClientChatMessage = {
      id: clientTempId,
      clientTempId,
      groupId,
      senderId: sender.id,
      senderUsername: sender.username,
      senderAvatarUrl: sender.avatarUrl ?? null,
      content: trimmed,
      ...(sentAttachments.length > 0 ? { attachments: sentAttachments } : {}),
      kind: 'text',
      createdAt: new Date().toISOString(),
      deliveryState: 'sending',
    };

    setMessages((prev) => [...prev, optimistic]);
    this.updateDraft(groupId, (prev) => ({
      ...prev,
      draftText: '',
      pendingAttachments: [],
      error: null,
    }));
    this.hooks.onSoundCue?.('chat_send');

    try {
      const persisted = await this.transport.sendMessage(groupId, {
        content: trimmed,
        ...(attachmentIds.length > 0 ? { attachmentIds } : {}),
      });
      setMessages((prev) => {
        if (prev.some((m) => m.id === persisted.id)) {
          return prev.filter((m) => m.id !== clientTempId);
        }
        return prev.map((m) =>
          m.id === clientTempId ? { ...persisted, deliveryState: 'sent' } : m,
        );
      });
      return true;
    } catch (err) {
      this.hooks.onSoundCue?.('action_error');
      this.setError(
        groupId,
        err instanceof Error ? err.message : 'Failed to send message',
      );
      setMessages((prev) =>
        prev.map((m) => (m.id === clientTempId ? { ...m, deliveryState: 'failed' } : m)),
      );
      return false;
    }
  }

  syncReadCursor(groupId: string, messages: ClientChatMessage[], isVisible = true): void {
    if (!isVisible) return;
    let latestServerMsg: ClientChatMessage | undefined;
    for (let i = messages.length - 1; i >= 0; i -= 1) {
      const m = messages[i]!;
      if (m.groupId === groupId && m.deliveryState !== 'sending' && m.deliveryState !== 'failed') {
        latestServerMsg = m;
        break;
      }
    }
    if (!latestServerMsg) return;
    if (this.lastMarkedRead.get(groupId) === latestServerMsg.id) return;
    this.lastMarkedRead.set(groupId, latestServerMsg.id);
    void this.transport.markRead(groupId, latestServerMsg.id).catch(() => {
      // Allow retry on next sync cycle if transport failed
      if (this.lastMarkedRead.get(groupId) === latestServerMsg!.id) {
        this.lastMarkedRead.delete(groupId);
      }
    });
  }
}
