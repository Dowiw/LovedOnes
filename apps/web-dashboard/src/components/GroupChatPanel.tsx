'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Bell,
  BellOff,
  Check,
  CheckCheck,
  Download,
  FileText,
  Image as ImageIcon,
  Loader2,
  MapPin,
  Maximize2,
  Mic,
  Paperclip,
  Play,
  Send,
  Square,
  X,
} from 'lucide-react';
import {
  resolveMessageDeliveryStatus,
  type ClientChatMessage,
  type GroupChatReadCursor,
} from '@loved-ones/shared';
import { formatBytes, getChatAttachmentUrl, type GroupItem } from '@/lib/api';
import type {
  GroupChatController,
  GroupChatUserIdentity,
  SetChatMessages,
} from '@/lib/groupChat';
import {
  createBaselineVoiceLevels,
  startVoiceMemoRecorder,
  type ActiveVoiceRecorderHandle,
} from '@/lib/voiceRecorder';
import { LoadingListSkeleton } from '@/components/LoadingSkeletons';

export function formatAudioTimer(durationMs?: number | null): string {
  const totalSec =
    typeof durationMs === 'number' && Number.isFinite(durationMs) && durationMs > 0
      ? Math.max(1, Math.round(durationMs / 1000))
      : 0;
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function InlineChatVideoCard({
  url,
  durationMs,
  className,
}: {
  url: string;
  durationMs?: number | null;
  className?: string;
}) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const clickTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);

  useEffect(() => {
    return () => {
      if (clickTimerRef.current) {
        clearTimeout(clickTimerRef.current);
        clickTimerRef.current = null;
      }
    };
  }, []);

  const handleClick = () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
    }
    clickTimerRef.current = setTimeout(() => {
      clickTimerRef.current = null;
      const el = videoRef.current;
      if (!el) return;
      if (el.paused) {
        void el.play().catch(() => {});
      } else {
        el.pause();
      }
    }, 240);
  };

  const handleDoubleClick = () => {
    if (clickTimerRef.current) {
      clearTimeout(clickTimerRef.current);
      clickTimerRef.current = null;
    }
    const el = videoRef.current;
    if (!el) return;
    if (typeof el.requestFullscreen === 'function') {
      void el.requestFullscreen().catch(() => {});
    } else if (
      'webkitEnterFullscreen' in el &&
      typeof (el as HTMLVideoElement & { webkitEnterFullscreen?: () => void }).webkitEnterFullscreen === 'function'
    ) {
      (el as HTMLVideoElement & { webkitEnterFullscreen: () => void }).webkitEnterFullscreen();
    }
  };

  const showDuration = typeof durationMs === 'number' && durationMs > 0;

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={isPlaying ? 'Pause video. Double click for fullscreen.' : 'Play video. Double click for fullscreen.'}
      onClick={handleClick}
      onDoubleClick={handleDoubleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleClick();
        }
      }}
      className={`relative block cursor-pointer select-none overflow-hidden bg-zinc-900 ${className ?? ''}`}
    >
      <video
        ref={videoRef}
        preload="metadata"
        playsInline
        src={url}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
        className="block h-full w-full object-cover"
      />
      {!isPlaying && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/15">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-zinc-950/60 pl-0.5 text-white backdrop-blur-sm">
            <Play className="h-5 w-5 fill-current" />
          </span>
        </span>
      )}
      {!isPlaying && showDuration && (
        <span className="pointer-events-none absolute bottom-2 right-2 rounded-full bg-zinc-950/65 px-2 py-0.5 font-mono text-[10px] text-white backdrop-blur-sm">
          {formatAudioTimer(durationMs)}
        </span>
      )}
    </div>
  );
}

export interface ChatAlertsControls {
  enabled: boolean;
  browserPermission: NotificationPermission | 'unsupported';
  onToggle: () => void;
  onEnableBrowserNotifications: () => void;
}

export interface GroupChatPanelProps {
  variant?: 'compact' | 'focus';
  chatFilter?: 'all' | 'media';
  sessionUser: GroupChatUserIdentity;
  activeGroup: GroupItem | null;
  messages: ClientChatMessage[];
  messagesLoading: boolean;
  readCursors: GroupChatReadCursor[];
  setMessages: SetChatMessages;
  controller: GroupChatController;
  alerts: ChatAlertsControls;
  onOpenLightbox: (img: { url: string; filename: string }) => void;
  onSelectSharedPlace: (msg: ClientChatMessage) => void;
  onExpandFocus?: () => void;
}

export function GroupChatPanel({
  variant = 'compact',
  chatFilter = 'all',
  sessionUser,
  activeGroup,
  messages,
  messagesLoading,
  readCursors,
  setMessages,
  controller,
  alerts,
  onOpenLightbox,
  onSelectSharedPlace,
  onExpandFocus,
}: GroupChatPanelProps) {
  const isFocus = variant === 'focus';
  const groupId = activeGroup?.id ?? null;

  const [draft, setDraft] = useState(() => controller.getDraft(groupId));
  const [chatDragOver, setChatDragOver] = useState(false);
  const [voiceRecording, setVoiceRecording] = useState(false);
  const [voiceRecordMs, setVoiceRecordMs] = useState(0);
  const [voiceLevels, setVoiceLevels] = useState<number[]>(createBaselineVoiceLevels);

  const chatBottomRef = useRef<HTMLDivElement | null>(null);
  const chatFileInputRef = useRef<HTMLInputElement | null>(null);
  const voiceHandleRef = useRef<ActiveVoiceRecorderHandle | null>(null);

  useEffect(() => {
    setDraft(controller.getDraft(groupId));
    return controller.subscribe(() => {
      setDraft(controller.getDraft(groupId));
    });
  }, [controller, groupId]);

  useEffect(() => {
    return () => {
      voiceHandleRef.current?.stop(true);
      voiceHandleRef.current = null;
    };
  }, [groupId]);

  const lastScrolledGroupRef = useRef<string | null>(null);

  useEffect(() => {
    const isGroupSwitch = lastScrolledGroupRef.current !== groupId;
    lastScrolledGroupRef.current = groupId;
    chatBottomRef.current?.scrollIntoView({
      behavior: isGroupSwitch ? 'auto' : 'smooth',
    });
  }, [messages.length, groupId]);

  const chatMessagesById = useMemo(
    () => new Map(messages.map((m) => [m.id, m])),
    [messages],
  );

  const visibleMessages =
    chatFilter === 'media'
      ? messages.filter((m) => (m.attachments?.length ?? 0) > 0)
      : messages;

  const mediaSizingClass = isFocus
    ? 'max-h-72 w-full max-w-[min(22rem,74vw)] sm:max-w-[400px] md:max-w-[440px]'
    : 'max-h-40 w-full max-w-[210px] sm:max-h-44 sm:max-w-[224px] md:max-h-48 md:max-w-[240px]';

  const audioWidthClass = isFocus ? 'w-64 sm:w-72 max-w-full' : 'w-52 max-w-full';

  const handleUploadFiles = (files: FileList | File[]) => {
    if (!groupId) return;
    void controller.uploadFiles(groupId, files);
  };

  const handleStartVoiceMemo = async () => {
    if (!groupId || voiceRecording) return;
    controller.setError(groupId, null);
    setVoiceRecording(true);
    const handle = await startVoiceMemoRecorder({
      onLevels: setVoiceLevels,
      onElapsedMs: setVoiceRecordMs,
      onRecorded: (file, durationMs) => {
        void controller.uploadFiles(groupId, [file], {
          filename: file.name,
          durationMs,
        });
      },
      onStopped: () => {
        voiceHandleRef.current = null;
        setVoiceRecording(false);
      },
      onError: (msg) => {
        voiceHandleRef.current = null;
        setVoiceRecording(false);
        controller.setError(groupId, msg);
      },
    });
    if (handle) {
      voiceHandleRef.current = handle;
    }
  };

  const handleStopVoiceMemo = (cancel = false) => {
    if (voiceHandleRef.current) {
      voiceHandleRef.current.stop(cancel);
    } else {
      setVoiceRecording(false);
    }
  };

  const handleSendChat = (e: React.FormEvent) => {
    e.preventDefault();
    if (!groupId) return;
    void controller.sendMessage({
      groupId,
      sender: sessionUser,
      setMessages,
    });
  };

  return (
    <div
      key={`tab-chat-${variant}`}
      onDragOver={(e) => {
        if (e.dataTransfer?.types.includes('Files')) {
          e.preventDefault();
          setChatDragOver(true);
        }
      }}
      onDragLeave={() => setChatDragOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setChatDragOver(false);
        if (e.dataTransfer?.files?.length) {
          handleUploadFiles(e.dataTransfer.files);
        }
      }}
      className={`lo-tab-enter relative flex min-h-0 flex-1 flex-col overflow-hidden ${
        isFocus ? '' : 'min-h-[260px]'
      } ${chatDragOver ? 'ring-2 ring-inset ring-emerald-500/70' : ''}`}
    >
      {chatDragOver && (
        <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-white/85 text-xs font-semibold text-zinc-900 backdrop-blur-sm dark:bg-zinc-900/85 dark:text-zinc-100">
          Drop photos, audio, video, or files to attach
        </div>
      )}

      {(!isFocus || alerts.browserPermission === 'default' || alerts.browserPermission === 'denied') && (
        <div
          className={`flex items-center justify-between border-b border-zinc-100 px-3 py-1.5 text-[11px] text-zinc-500 dark:border-zinc-800 dark:text-zinc-400 ${
            isFocus ? 'bg-white/60 dark:bg-zinc-900/40' : ''
          }`}
        >
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={alerts.onToggle}
              className="lo-press flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium text-zinc-700 transition hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800"
              title={
                alerts.enabled
                  ? 'Mute sound and notification alerts'
                  : 'Unmute sound and notification alerts'
              }
            >
              {alerts.enabled ? (
                <Bell className="h-3 w-3 text-zinc-950 dark:text-zinc-100" />
              ) : (
                <BellOff className="h-3 w-3 text-zinc-400 dark:text-zinc-500" />
              )}
              {alerts.enabled ? 'Alerts on' : 'Muted'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            {alerts.browserPermission === 'default' && (
              <button
                type="button"
                onClick={alerts.onEnableBrowserNotifications}
                className="lo-press rounded-md bg-zinc-950 px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                Enable notification alerts
              </button>
            )}
            {alerts.browserPermission === 'granted' && !isFocus && (
              <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                Alerts ready
              </span>
            )}
            {alerts.browserPermission === 'denied' && (
              <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                Notifications blocked
              </span>
            )}
            {!isFocus && onExpandFocus && (
              <button
                type="button"
                onClick={onExpandFocus}
                title="Open full-screen chat focus view"
                aria-label="Open full-screen chat focus view"
                className="lo-press flex items-center gap-1 rounded-md border border-zinc-200/80 bg-white px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700 hover:bg-zinc-100 hover:text-zinc-950 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <Maximize2 className="h-3 w-3" />
                <span className="hidden sm:inline">Expand</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Scrollable timeline */}
      <div className={`flex-1 overflow-y-auto ${isFocus ? 'px-3 py-4 sm:px-6' : 'p-3'}`}>
        <div className={`space-y-2 ${isFocus ? 'mx-auto w-full max-w-3xl space-y-3' : ''}`}>
          {visibleMessages.map((m) => {
            if (m.kind === 'system_place_created') {
              return (
                <div key={m.id} className="my-1 flex justify-center">
                  <button
                    type="button"
                    onClick={() => onSelectSharedPlace(m)}
                    className="lo-press inline-flex max-w-[92%] items-center gap-1.5 rounded-full border border-zinc-200/80 bg-zinc-50 px-3 py-1.5 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/80 dark:text-zinc-200 dark:hover:bg-zinc-800"
                  >
                    <MapPin className="h-3 w-3 shrink-0 text-emerald-600 dark:text-emerald-400" />
                    <span className="truncate">{m.content}</span>
                    <span className="text-[10px] text-zinc-400 dark:text-zinc-500">
                      ·{' '}
                      {new Date(m.createdAt).toLocaleTimeString([], {
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>
                  </button>
                </div>
              );
            }

            const mine = m.senderId === sessionUser.id;
            const atts = m.attachments ?? [];
            const visualAtts = atts.filter(
              (att) => att.kind === 'image' || att.kind === 'video',
            );
            const audioAtts = atts.filter((att) => att.kind === 'audio');
            const bubbleAtts = atts.filter(
              (att) =>
                att.kind !== 'image' && att.kind !== 'video' && att.kind !== 'audio',
            );
            const showAttachedCaption =
              visualAtts.length > 0 && bubbleAtts.length === 0 && Boolean(m.content);
            const receipt = mine
              ? resolveMessageDeliveryStatus(m, readCursors, sessionUser.id, chatMessagesById)
              : null;

            return (
              <div
                key={m.id}
                className={`flex flex-col gap-1.5 ${mine ? 'items-end' : 'items-start'}`}
              >
                <div className="text-[10px] text-zinc-400 dark:text-zinc-500">
                  {m.senderUsername} · {new Date(m.createdAt).toLocaleTimeString()}
                </div>
                {visualAtts.length > 0 && (
                  <div
                    className={`max-w-[88%] overflow-hidden rounded-2xl border-0 ${
                      isFocus ? 'w-[260px] sm:w-[300px]' : 'w-[220px]'
                    }`}
                  >
                    <div className="flex flex-col gap-0.5">
                      {visualAtts.map((att) => {
                        const url = getChatAttachmentUrl(m.groupId, att.id);
                        if (att.kind === 'image') {
                          return (
                            <button
                              key={att.id}
                              type="button"
                              onClick={() =>
                                onOpenLightbox({ url, filename: att.originalFilename })
                              }
                              className="block w-full overflow-hidden border-0 bg-zinc-900/5 p-0 focus:outline-none"
                            >
                              <img
                                src={url}
                                alt={att.originalFilename}
                                loading="lazy"
                                className="block aspect-[4/3] w-full object-cover transition hover:opacity-95"
                              />
                            </button>
                          );
                        }
                        return (
                          <InlineChatVideoCard
                            key={att.id}
                            url={url}
                            durationMs={att.durationMs}
                            className="aspect-[4/3] w-full"
                          />
                        );
                      })}
                    </div>
                    {showAttachedCaption && (
                      <div
                        className={`whitespace-pre-wrap break-words px-3 py-2 ${
                          isFocus ? 'text-sm' : 'text-xs'
                        } ${
                          mine
                            ? 'lo-chat-mine bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                            : 'bg-zinc-100 text-zinc-900 dark:bg-zinc-800 dark:text-zinc-100'
                        }`}
                      >
                        {m.content}
                      </div>
                    )}
                  </div>
                )}
                {audioAtts.length > 0 && (
                  <div
                    className={`flex max-w-[88%] flex-col gap-1.5 ${
                      mine ? 'items-end' : 'items-start'
                    }`}
                  >
                    {audioAtts.map((att) => {
                      const url = getChatAttachmentUrl(m.groupId, att.id);
                      const isVoiceMemo = att.originalFilename.startsWith('voice-memo-');
                      const timerLabel = formatAudioTimer(att.durationMs);
                      return (
                        <div
                          key={att.id}
                          className={`flex flex-col gap-0.5 ${
                            mine ? 'items-end' : 'items-start'
                          }`}
                        >
                          <div className="flex w-full items-center justify-between gap-2 text-[10px] text-zinc-500 dark:text-zinc-400">
                            {!isVoiceMemo && (
                              <span className="truncate font-medium">
                                {att.originalFilename}
                              </span>
                            )}
                            {(isVoiceMemo ||
                              (typeof att.durationMs === 'number' && att.durationMs > 0)) && (
                              <span className={`font-mono ${isVoiceMemo ? 'ml-auto' : ''}`}>
                                {timerLabel}
                              </span>
                            )}
                          </div>
                          <audio
                            controls
                            preload="metadata"
                            src={url}
                            className={`block h-8 ${audioWidthClass}`}
                          />
                        </div>
                      );
                    })}
                  </div>
                )}
                {(bubbleAtts.length > 0 || (m.content && !showAttachedCaption)) && (
                  <div
                    className={`max-w-[88%] space-y-2 rounded-lg px-3 py-2 ${
                      isFocus ? 'text-sm sm:max-w-[75%] sm:px-3.5 sm:py-2.5' : 'text-xs'
                    } ${
                      mine
                        ? 'lo-chat-mine bg-zinc-950 text-white dark:bg-zinc-100 dark:text-zinc-950'
                        : 'border border-zinc-200/80 bg-zinc-50 text-zinc-900 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100'
                    }`}
                  >
                    {bubbleAtts.length > 0 && (
                      <div className="space-y-1.5">
                        {bubbleAtts.map((att) => {
                          const url = getChatAttachmentUrl(m.groupId, att.id);
                          return (
                            <a
                              key={att.id}
                              href={url}
                              download={att.originalFilename}
                              className="flex items-center gap-2 rounded-md bg-black/10 px-2.5 py-1.5 text-[11px] hover:bg-black/15 dark:bg-white/10 dark:hover:bg-white/15"
                            >
                              <FileText className="h-3.5 w-3.5 shrink-0" />
                              <span className="min-w-0 flex-1 truncate font-medium">
                                {att.originalFilename}
                              </span>
                              <span className="shrink-0 font-mono text-[10px] opacity-75">
                                {formatBytes(att.byteSize)}
                              </span>
                              <Download className="h-3 w-3 shrink-0" />
                            </a>
                          );
                        })}
                      </div>
                    )}
                    {m.content && (
                      <div className="whitespace-pre-wrap break-words">{m.content}</div>
                    )}
                  </div>
                )}
                {receipt && (
                  <div
                    title={
                      receipt.status === 'read'
                        ? `Read by ${receipt.readers.map((r) => r.username).join(', ')}`
                        : receipt.status
                    }
                    className="mt-0.5 flex items-center gap-1 text-[10px] text-zinc-400 dark:text-zinc-500"
                  >
                    {receipt.status === 'sending' && <span>Sending…</span>}
                    {receipt.status === 'failed' && (
                      <span className="text-rose-500">Failed to send</span>
                    )}
                    {receipt.status === 'sent' && (
                      <>
                        <Check className="h-3 w-3" strokeWidth={1.5} />
                        <span>Sent</span>
                      </>
                    )}
                    {receipt.status === 'read' && (
                      <>
                        <CheckCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" strokeWidth={1.5} />
                        <span>
                          Read by{' '}
                          {receipt.readers
                            .slice(0, 2)
                            .map((r) => r.username)
                            .join(', ')}
                          {receipt.readers.length > 2
                            ? ` +${receipt.readers.length - 2}`
                            : ''}
                        </span>
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
          {messagesLoading && visibleMessages.length === 0 && (
            <LoadingListSkeleton rows={3} variant="chat" label="Loading messages…" />
          )}
          {!messagesLoading && visibleMessages.length === 0 && (
            <div className="py-10 text-center text-xs text-zinc-400 dark:text-zinc-500">
              {chatFilter === 'media'
                ? 'No photos, voice memos, videos, or files shared in this group yet.'
                : 'No messages yet.'}
            </div>
          )}
          <div ref={chatBottomRef} />
        </div>
      </div>

      {/* Pending Attachments / Upload Errors */}
      {(draft.pendingAttachments.length > 0 || draft.uploadingCount > 0 || draft.error) && (
        <div className="border-t border-zinc-100 bg-zinc-50/80 px-2.5 py-2 dark:border-zinc-800 dark:bg-zinc-900/70">
          <div className={`space-y-1.5 ${isFocus ? 'mx-auto w-full max-w-3xl sm:px-3' : ''}`}>
            {draft.error && (
              <p className="text-[11px] text-rose-600 dark:text-rose-400">{draft.error}</p>
            )}
            <div className="flex flex-wrap gap-1.5">
              {draft.pendingAttachments.map((att) => (
                <span
                  key={att.id}
                  className="inline-flex max-w-[180px] items-center gap-1 rounded-md border border-zinc-200 bg-white px-2 py-0.5 text-[10px] font-medium text-zinc-800 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
                >
                  {att.kind === 'image' ? (
                    <ImageIcon className="h-3 w-3 shrink-0" />
                  ) : att.kind === 'audio' ? (
                    <Mic className="h-3 w-3 shrink-0" />
                  ) : att.kind === 'video' ? (
                    <Play className="h-3 w-3 shrink-0" />
                  ) : (
                    <FileText className="h-3 w-3 shrink-0" />
                  )}
                  <span className="truncate">
                    {att.kind === 'audio' && att.originalFilename.startsWith('voice-memo-')
                      ? formatAudioTimer(att.durationMs)
                      : att.originalFilename}
                  </span>
                  <button
                    type="button"
                    aria-label={`Remove ${att.originalFilename}`}
                    onClick={() => {
                      if (groupId) controller.removePendingAttachment(groupId, att.id);
                    }}
                    className="ml-0.5 text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100"
                  >
                    <X className="h-3 w-3" />
                  </button>
                </span>
              ))}
              {draft.uploadingCount > 0 && (
                <span className="inline-flex items-center gap-1 rounded-md bg-zinc-200/70 px-2 py-0.5 text-[10px] font-medium text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                  <Loader2 className="h-3 w-3 animate-spin" />
                  Uploading ({draft.uploadingCount})…
                </span>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Composer */}
      <form
        onSubmit={handleSendChat}
        className={`border-t border-zinc-100 dark:border-zinc-800 ${
          isFocus ? 'bg-white/80 px-3 py-2.5 dark:bg-zinc-900/60 sm:px-6 sm:py-3' : 'p-2.5'
        }`}
      >
        <div
          className={`flex items-center gap-1.5 ${
            isFocus ? 'mx-auto w-full max-w-3xl sm:gap-2' : ''
          }`}
        >
          <input
            ref={chatFileInputRef}
            type="file"
            multiple
            className="hidden"
            onChange={(e) => {
              if (e.target.files?.length) {
                handleUploadFiles(e.target.files);
              }
              e.target.value = '';
            }}
          />
          {!voiceRecording ? (
            <>
              <button
                type="button"
                disabled={!activeGroup}
                onClick={() => chatFileInputRef.current?.click()}
                title="Attach photo, audio, video, or file"
                aria-label="Attach photo or file"
                className={`lo-press flex shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 ${
                  isFocus ? 'h-9 w-9 sm:h-10 sm:w-10' : 'h-8 w-8'
                }`}
              >
                <Paperclip className="h-3.5 w-3.5" />
              </button>

              <button
                type="button"
                disabled={!activeGroup}
                onClick={() => void handleStartVoiceMemo()}
                title="Record voice memo"
                aria-label="Record voice memo"
                className={`lo-press flex shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-50 disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 ${
                  isFocus ? 'h-9 w-9 sm:h-10 sm:w-10' : 'h-8 w-8'
                }`}
              >
                <Mic className="h-3.5 w-3.5" />
              </button>

              <input
                type="text"
                value={draft.draftText}
                onChange={(e) => {
                  if (groupId) controller.setDraftText(groupId, e.target.value);
                }}
                onPaste={(e) => {
                  const files = e.clipboardData?.files;
                  if (files && files.length > 0) {
                    e.preventDefault();
                    handleUploadFiles(files);
                  }
                }}
                disabled={!activeGroup}
                placeholder={activeGroup ? 'Message or paste image...' : 'Select a group'}
                className={`min-w-0 flex-1 rounded-lg border border-zinc-200 bg-zinc-50 text-zinc-900 placeholder:text-zinc-400 focus:border-zinc-400 focus:bg-white focus:outline-none disabled:opacity-50 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:placeholder:text-zinc-500 dark:focus:border-zinc-500 dark:focus:bg-zinc-800 ${
                  isFocus ? 'px-3.5 py-2 text-sm sm:py-2.5' : 'px-3 py-2 text-xs'
                }`}
              />
              <button
                type="submit"
                disabled={
                  !activeGroup ||
                  draft.uploadingCount > 0 ||
                  (!draft.draftText.trim() && draft.pendingAttachments.length === 0)
                }
                aria-label="Send message"
                className={`lo-press flex shrink-0 items-center justify-center rounded-lg bg-zinc-950 text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200 ${
                  isFocus ? 'h-9 px-3.5 sm:h-10 sm:px-4' : 'h-8 px-3'
                }`}
              >
                <Send className="h-3.5 w-3.5" />
              </button>
            </>
          ) : (
            <div className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-lg border border-rose-300 bg-rose-50 px-2.5 py-1.5 text-[11px] font-semibold text-rose-700 dark:border-rose-500/40 dark:bg-rose-950/60 dark:text-rose-300">
              <div className="flex shrink-0 items-center gap-1.5">
                <span className="h-2 w-2 animate-pulse rounded-full bg-rose-600" />
                <span className="font-mono tabular-nums">{formatAudioTimer(voiceRecordMs)}</span>
              </div>

              <div
                aria-hidden="true"
                className="flex h-5 min-w-0 flex-1 items-center justify-center gap-[3px] px-1"
              >
                {voiceLevels.map((lvl, idx) => (
                  <span
                    key={idx}
                    className="w-[3px] rounded-full bg-rose-500 transition-[height] duration-75 dark:bg-rose-400"
                    style={{ height: `${Math.max(3, Math.round(lvl * 20))}px` }}
                  />
                ))}
              </div>

              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => handleStopVoiceMemo(false)}
                  title="Stop and attach voice memo"
                  aria-label="Stop and attach voice memo"
                  className="lo-press flex h-6 items-center gap-1 rounded-md bg-rose-600 px-2 text-[10px] font-semibold text-white hover:bg-rose-500"
                >
                  <Square className="h-2.5 w-2.5 fill-current" />
                  <span>Done</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleStopVoiceMemo(true)}
                  title="Cancel voice memo"
                  aria-label="Cancel voice memo"
                  className="rounded-md p-1 text-rose-500 hover:bg-rose-100 hover:text-rose-800 dark:hover:bg-rose-900/50 dark:hover:text-rose-200"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          )}
        </div>
      </form>
    </div>
  );
}
