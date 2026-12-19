import { describe, expect, it, vi } from 'vitest';
import type {
  ChatMessage,
  ClientChatMessage,
  MessageAttachment,
} from '@loved-ones/shared';
import {
  createWebChatTransport,
  GroupChatController,
  MAX_CHAT_ATTACHMENTS,
  type ChatSocketLike,
  type ChatTransport,
} from '../lib/groupChat';

function makeAttachment(id: string): MessageAttachment {
  return {
    id,
    groupId: 'g1',
    messageId: null,
    uploaderId: 'u1',
    kind: 'image',
    mimeType: 'image/jpeg',
    originalFilename: `${id}.jpg`,
    byteSize: 1024,
    sha256: '0'.repeat(64),
    width: 100,
    height: 100,
    durationMs: null,
    createdAt: '2026-12-14T12:00:00.000Z',
  };
}

function makeFakeTransport(overrides: Partial<ChatTransport> = {}): {
  transport: ChatTransport;
  sent: Array<{ groupId: string; payload: { content: string; attachmentIds?: string[] } }>;
  marked: Array<{ groupId: string; lastReadMessageId: string }>;
} {
  const sent: Array<{ groupId: string; payload: { content: string; attachmentIds?: string[] } }> =
    [];
  const marked: Array<{ groupId: string; lastReadMessageId: string }> = [];
  let seq = 1;

  const transport: ChatTransport = {
    uploadAttachment:
      overrides.uploadAttachment ??
      (async (_groupId, file) => {
        const name = file instanceof File ? file.name : 'blob.bin';
        return makeAttachment(`att-${seq++}-${name}`);
      }),
    sendMessage:
      overrides.sendMessage ??
      (async (groupId, payload) => {
        sent.push({ groupId, payload });
        return {
          id: `msg-${seq++}`,
          groupId,
          senderId: 'u1',
          senderUsername: 'alice',
          senderAvatarUrl: null,
          content: payload.content,
          attachments: (payload.attachmentIds ?? []).map((id) => makeAttachment(id)),
          kind: 'text',
          createdAt: '2026-12-14T12:00:00.000Z',
        };
      }),
    markRead:
      overrides.markRead ??
      (async (groupId, lastReadMessageId) => {
        marked.push({ groupId, lastReadMessageId });
      }),
  };

  return { transport, sent, marked };
}

describe('GroupChatController seam', () => {
  it('isolates drafts per group, enforces attachment slot cap, and allows removal', async () => {
    const { transport } = makeFakeTransport();
    const controller = new GroupChatController(transport);

    controller.setDraftText('g1', 'Hello family');
    controller.setDraftText('g2', 'Weekend plan');

    expect(controller.getDraft('g1').draftText).toBe('Hello family');
    expect(controller.getDraft('g2').draftText).toBe('Weekend plan');

    const files = Array.from({ length: MAX_CHAT_ATTACHMENTS + 2 }, (_, idx) =>
      new File(['x'], `photo-${idx}.jpg`, { type: 'image/jpeg' }),
    );
    const uploaded = await controller.uploadFiles('g1', files);
    expect(uploaded).toHaveLength(MAX_CHAT_ATTACHMENTS);
    expect(controller.getDraft('g1').pendingAttachments).toHaveLength(MAX_CHAT_ATTACHMENTS);
    expect(controller.getDraft('g2').pendingAttachments).toHaveLength(0);

    // Extra upload rejected when full
    const overflow = await controller.uploadFiles('g1', [
      new File(['y'], 'extra.jpg', { type: 'image/jpeg' }),
    ]);
    expect(overflow).toHaveLength(0);
    expect(controller.getDraft('g1').error).toContain(String(MAX_CHAT_ATTACHMENTS));

    const firstId = controller.getDraft('g1').pendingAttachments[0]!.id;
    controller.removePendingAttachment('g1', firstId);
    expect(controller.getDraft('g1').pendingAttachments).toHaveLength(MAX_CHAT_ATTACHMENTS - 1);
  });

  it('dispatches optimistic message, emits cue, reconciles persisted echo, and clears draft', async () => {
    let messages: ClientChatMessage[] = [];
    const setMessages = (updater: (prev: ClientChatMessage[]) => ClientChatMessage[]) => {
      messages = updater(messages);
    };
    const cues: string[] = [];

    let resolveSend!: (msg: ChatMessage) => void;
    const { transport } = makeFakeTransport({
      sendMessage: () =>
        new Promise<ChatMessage>((resolve) => {
          resolveSend = resolve;
        }),
    });

    const controller = new GroupChatController(transport, {
      onSoundCue: (cue) => cues.push(cue),
    });

    await controller.uploadFiles('g1', [new File(['x'], 'trail.jpg', { type: 'image/jpeg' })]);
    controller.setDraftText('g1', '  On the trail!  ');

    const sendPromise = controller.sendMessage({
      groupId: 'g1',
      sender: { id: 'u1', username: 'alice' },
      setMessages,
    });

    // Immediately creates optimistic message and clears draft
    expect(cues).toEqual(['chat_send']);
    expect(controller.getDraft('g1').draftText).toBe('');
    expect(controller.getDraft('g1').pendingAttachments).toHaveLength(0);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.deliveryState).toBe('sending');
    expect(messages[0]?.content).toBe('On the trail!');

    // Simulate socket broadcast arriving before ack (dedupes optimistic placeholder)
    const persisted: ChatMessage = {
      id: 'server-msg-1',
      groupId: 'g1',
      senderId: 'u1',
      senderUsername: 'alice',
      senderAvatarUrl: null,
      content: 'On the trail!',
      kind: 'text',
      createdAt: '2026-12-14T12:01:00.000Z',
    };
    setMessages((prev) => [...prev, { ...persisted, deliveryState: 'sent' }]);
    resolveSend(persisted);

    const ok = await sendPromise;
    expect(ok).toBe(true);
    expect(messages).toHaveLength(1);
    expect(messages[0]?.id).toBe('server-msg-1');
  });

  it('marks optimistic message failed and triggers action_error cue on transport failure', async () => {
    let messages: ClientChatMessage[] = [];
    const cues: string[] = [];
    const { transport } = makeFakeTransport({
      sendMessage: async () => {
        throw new Error('Gateway offline');
      },
    });
    const controller = new GroupChatController(transport, {
      onSoundCue: (cue) => cues.push(cue),
    });

    controller.setDraftText('g1', 'Check-in');
    const ok = await controller.sendMessage({
      groupId: 'g1',
      sender: { id: 'u1', username: 'alice' },
      setMessages: (fn) => {
        messages = fn(messages);
      },
    });

    expect(ok).toBe(false);
    expect(cues).toEqual(['chat_send', 'action_error']);
    expect(messages[0]?.deliveryState).toBe('failed');
    expect(controller.getDraft('g1').error).toBe('Gateway offline');
  });

  it('deduplicates read-cursor updates and skips unsent local messages', async () => {
    const { transport, marked } = makeFakeTransport();
    const controller = new GroupChatController(transport);

    const list: ClientChatMessage[] = [
      {
        id: 'm1',
        groupId: 'g1',
        senderId: 'u2',
        senderUsername: 'ben',
        content: 'First',
        kind: 'text',
        createdAt: '2026-12-14T12:00:00.000Z',
        deliveryState: 'sent',
      },
      {
        id: 'temp-2',
        groupId: 'g1',
        senderId: 'u1',
        senderUsername: 'alice',
        content: 'Unsent',
        kind: 'text',
        createdAt: '2026-12-14T12:00:05.000Z',
        deliveryState: 'sending',
      },
    ];

    controller.syncReadCursor('g1', list, false);
    expect(marked).toHaveLength(0);

    controller.syncReadCursor('g1', list, true);
    controller.syncReadCursor('g1', list, true);
    expect(marked).toEqual([{ groupId: 'g1', lastReadMessageId: 'm1' }]);

    controller.clearReadTracking('g1');
    controller.syncReadCursor('g1', list, true);
    expect(marked).toHaveLength(2);
  });

  it('uses connected Socket.io ack/emit in createWebChatTransport and falls back when disconnected', async () => {
    const emitted: Array<{ event: string; payload: unknown }> = [];
    const connectedSocket: ChatSocketLike = {
      connected: true,
      emit: (event, payload, ack) => {
        emitted.push({ event, payload });
        if (ack) {
          ack({
            ok: true,
            message: {
              id: 'sock-1',
              groupId: 'g1',
              senderId: 'u1',
              senderUsername: 'alice',
              content: 'via socket',
              kind: 'text',
              createdAt: '2026-12-14T12:00:00.000Z',
            },
          });
        }
      },
    };

    const transport = createWebChatTransport({
      getAccessToken: () => 'jwt-token',
      getSocket: () => connectedSocket,
    });

    const sent = await transport.sendMessage('g1', { content: 'via socket' });
    expect(sent.id).toBe('sock-1');
    await transport.markRead('g1', 'sock-1');
    expect(emitted.map((e) => e.event)).toEqual(['chat:send', 'chat:read']);

    vi.stubGlobal(
      'window',
      {
        location: { port: '8080', protocol: 'http:', hostname: 'localhost', host: 'localhost:8080' },
        dispatchEvent: vi.fn(),
        localStorage: { getItem: () => null, setItem: vi.fn(), removeItem: vi.fn() },
      },
    );
    const fetchMock = vi.fn(async () =>
      new Response(
        JSON.stringify({
          message: {
            id: 'rest-1',
            groupId: 'g1',
            senderId: 'u1',
            senderUsername: 'alice',
            content: 'via rest',
            kind: 'text',
            createdAt: '2026-12-14T12:00:01.000Z',
          },
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const restTransport = createWebChatTransport({
      getAccessToken: () => 'jwt-token',
      getSocket: () => ({ connected: false, emit: vi.fn() }),
    });
    const restSent = await restTransport.sendMessage('g1', { content: 'via rest' });
    expect(restSent.id).toBe('rest-1');
    expect(fetchMock).toHaveBeenCalledTimes(1);
    vi.unstubAllGlobals();
  });
});
