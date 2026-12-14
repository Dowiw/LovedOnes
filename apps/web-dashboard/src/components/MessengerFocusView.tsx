'use client';

import React, { useMemo, useState } from 'react';
import {
  Bell,
  BellOff,
  MapPin,
  MessageSquare,
  Minimize2,
  PanelLeft,
  Plus,
  QrCode,
  Users,
  Video,
  X,
} from 'lucide-react';
import {
  isSafeAvatarUrl,
  type ClientChatMessage,
  type GroupChatReadCursor,
  type LocationBroadcast,
  type MessageAttachment,
  type PrivacyMode,
} from '@loved-ones/shared';
import type { GroupItem } from '@/lib/api';
import { GroupChatPanel } from '@/components/GroupChatPanel';

function formatFriendlyPrivacy(privacy: PrivacyMode): string {
  if (privacy === 'EXACT') return 'Exact location';
  if (privacy === 'FUZZED') return 'Approx. area';
  return 'Hidden';
}

export interface MessengerFocusViewProps {
  sessionUserId: string;
  groups: GroupItem[];
  activeGroup: GroupItem | null;
  locations: LocationBroadcast[];
  unreadChatCount: number;
  messages: ClientChatMessage[];
  messagesLoading: boolean;
  readCursors: GroupChatReadCursor[];
  chatMessagesById: Map<string, ClientChatMessage>;
  chatDragOver: boolean;
  setChatDragOver: (over: boolean) => void;
  chatInput: string;
  setChatInput: (val: string) => void;
  pendingAttachments: MessageAttachment[];
  setPendingAttachments: React.Dispatch<React.SetStateAction<MessageAttachment[]>>;
  uploadingAttachmentCount: number;
  chatAttachmentError: string | null;
  voiceRecording: boolean;
  voiceRecordMs: number;
  voiceLevels: number[];
  chatAlertsEnabled: boolean;
  browserNotifyPermission: NotificationPermission | 'unsupported';
  chatBottomRef: React.RefObject<HTMLDivElement | null>;
  chatFileInputRef: React.RefObject<HTMLInputElement | null>;
  onSelectGroup: (groupId: string) => void;
  newGroupName: string;
  setNewGroupName: (name: string) => void;
  creatingGroup: boolean;
  onCreateGroup: (e: React.FormEvent) => void;
  onOpenJoinQr: () => void;
  onOpenShareVideo: () => void;
  onLocateMember: (loc: LocationBroadcast) => void;
  onCollapseToInspector: () => void;
  onBackToMap: () => void;
  onToggleChatAlerts: () => void;
  onEnableBrowserNotifications: () => void;
  onUploadFiles: (files: FileList | File[]) => void;
  onStartVoiceMemo: () => void;
  onStopVoiceMemo: (cancel?: boolean) => void;
  onSendChat: (e: React.FormEvent) => void;
  onOpenLightbox: (img: { url: string; filename: string }) => void;
  onSelectSharedPlace: (msg: ClientChatMessage) => void;
}

export function MessengerFocusView({
  sessionUserId,
  groups,
  activeGroup,
  locations,
  unreadChatCount,
  messages,
  messagesLoading,
  readCursors,
  chatMessagesById,
  chatDragOver,
  setChatDragOver,
  chatInput,
  setChatInput,
  pendingAttachments,
  setPendingAttachments,
  uploadingAttachmentCount,
  chatAttachmentError,
  voiceRecording,
  voiceRecordMs,
  voiceLevels,
  chatAlertsEnabled,
  browserNotifyPermission,
  chatBottomRef,
  chatFileInputRef,
  onSelectGroup,
  newGroupName,
  setNewGroupName,
  creatingGroup,
  onCreateGroup,
  onOpenJoinQr,
  onOpenShareVideo,
  onLocateMember,
  onCollapseToInspector,
  onBackToMap,
  onToggleChatAlerts,
  onEnableBrowserNotifications,
  onUploadFiles,
  onStartVoiceMemo,
  onStopVoiceMemo,
  onSendChat,
  onOpenLightbox,
  onSelectSharedPlace,
}: MessengerFocusViewProps) {
  const [mobileRailOpen, setMobileRailOpen] = useState(false);
  const [showInlineNewGroup, setShowInlineNewGroup] = useState(false);
  const [chatFilter, setChatFilter] = useState<'all' | 'media'>('all');

  const mediaCount = useMemo(
    () => messages.reduce((acc, m) => acc + (m.attachments?.length ?? 0), 0),
    [messages],
  );

  const sidebarContent = (
    <div className="flex h-full flex-col">
      <div className="flex items-center justify-between gap-2 border-b border-zinc-200/80 px-3.5 py-3 dark:border-zinc-800">
        <div className="flex items-center gap-2">
          <MessageSquare className="h-4 w-4 text-zinc-900 dark:text-zinc-100" />
          <span className="text-sm font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
            Chats
          </span>
          <span className="rounded-full bg-zinc-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
            {groups.length}
          </span>
        </div>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={() => {
              setMobileRailOpen(false);
              onOpenJoinQr();
            }}
            title="Join group via QR or invite code"
            className="lo-press flex items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2 py-1 text-[11px] font-semibold text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
          >
            <QrCode className="h-3 w-3" />
            <span>Join</span>
          </button>
          <button
            type="button"
            onClick={() => setShowInlineNewGroup((v) => !v)}
            title="Create new group"
            className="lo-press flex items-center gap-1 rounded-lg bg-zinc-950 px-2 py-1 text-[11px] font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
          >
            <Plus className="h-3 w-3" />
            <span>New</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileRailOpen(false)}
            aria-label="Close group chats drawer"
            className="ml-0.5 rounded-lg p-1 text-zinc-500 hover:bg-zinc-100 hover:text-zinc-900 dark:hover:bg-zinc-800 dark:hover:text-zinc-100 md:hidden"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      {showInlineNewGroup && (
        <form
          onSubmit={(e) => {
            onCreateGroup(e);
            setShowInlineNewGroup(false);
          }}
          className="flex items-center gap-1.5 border-b border-zinc-200/80 bg-zinc-50 px-3 py-2 dark:border-zinc-800 dark:bg-zinc-900"
        >
          <input
            type="text"
            value={newGroupName}
            onChange={(e) => setNewGroupName(e.target.value)}
            placeholder="Group name..."
            className="min-w-0 flex-1 rounded-lg border border-zinc-200 bg-white px-2.5 py-1 text-xs text-zinc-900 focus:border-zinc-400 focus:outline-none dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100"
          />
          <button
            type="submit"
            disabled={creatingGroup || !newGroupName.trim()}
            className="lo-press rounded-lg bg-zinc-950 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-zinc-800 disabled:opacity-50 dark:bg-zinc-100 dark:text-zinc-950"
          >
            {creatingGroup ? 'Adding…' : 'Create'}
          </button>
        </form>
      )}

      <div className="flex-1 space-y-1 overflow-y-auto p-2">
        {groups.map((g) => {
          const isActive = activeGroup?.id === g.id;
          return (
            <button
              key={g.id}
              type="button"
              onClick={() => {
                onSelectGroup(g.id);
                setMobileRailOpen(false);
              }}
              className={`lo-press flex w-full items-center gap-2.5 rounded-xl px-2.5 py-2 text-left transition ${
                isActive
                  ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                  : 'text-zinc-800 hover:bg-zinc-100 dark:text-zinc-200 dark:hover:bg-zinc-800/80'
              }`}
            >
              <span
                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
                  isActive
                    ? 'bg-white/15 text-white dark:bg-zinc-900/15 dark:text-zinc-950'
                    : 'bg-zinc-200 text-zinc-800 dark:bg-zinc-800 dark:text-zinc-100'
                }`}
              >
                {g.name.slice(0, 1).toUpperCase()}
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center justify-between gap-1.5">
                  <span className="truncate text-xs font-semibold">{g.name}</span>
                  {isActive && unreadChatCount > 0 && (
                    <span className="flex h-4 min-w-4 items-center justify-center rounded-full bg-emerald-500 px-1 text-[10px] font-bold text-white">
                      {unreadChatCount > 9 ? '9+' : unreadChatCount}
                    </span>
                  )}
                </div>
                <div
                  className={`mt-0.5 truncate text-[10px] ${
                    isActive
                      ? 'text-zinc-300 dark:text-zinc-600'
                      : 'text-zinc-500 dark:text-zinc-400'
                  }`}
                >
                  {g.members.length} {g.members.length === 1 ? 'member' : 'members'} ·{' '}
                  {formatFriendlyPrivacy(g.myPrivacy)}
                </div>
              </div>
            </button>
          );
        })}

        {groups.length === 0 && (
          <div className="px-3 py-6 text-center text-xs text-zinc-500 dark:text-zinc-400">
            No groups yet. Create or join a group to start messaging.
          </div>
        )}
      </div>

      {/* Active group members quick locate strip */}
      {activeGroup && locations.length > 0 && (
        <div className="border-t border-zinc-200/80 p-3 dark:border-zinc-800">
          <div className="mb-2 flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
            <span className="flex items-center gap-1">
              <Users className="h-3 w-3" />
              On Map Now ({locations.length})
            </span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {locations.slice(0, 6).map((loc) => (
              <button
                key={loc.userId}
                type="button"
                onClick={() => {
                  setMobileRailOpen(false);
                  onLocateMember(loc);
                }}
                title={`View ${loc.username} on map`}
                className="lo-press inline-flex items-center gap-1.5 rounded-full border border-zinc-200/80 bg-white px-2 py-1 text-[11px] font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                <span className="flex h-4 w-4 shrink-0 items-center justify-center overflow-hidden rounded-full bg-zinc-900 text-[9px] font-bold text-white dark:bg-zinc-100 dark:text-zinc-950">
                  {isSafeAvatarUrl(loc.avatarUrl) ? (
                    <img
                      src={loc.avatarUrl}
                      alt={loc.username}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    loc.username.slice(0, 1).toUpperCase()
                  )}
                </span>
                <span className="max-w-[5.5rem] truncate">{loc.username}</span>
              </button>
            ))}
          </div>
        </div>
      )}
    </div>
  );

  return (
    <section
      aria-label="Full-focus group chat"
      className="lo-float-in pointer-events-auto absolute inset-0 z-20 flex flex-col bg-zinc-50/96 pb-[calc(4.15rem+var(--lo-safe-bottom,0px))] pl-[var(--lo-safe-left,0px)] pr-[var(--lo-safe-right,0px)] pt-[var(--lo-safe-top,0px)] backdrop-blur-xl dark:bg-zinc-950/96 sm:pb-[calc(4.5rem+var(--lo-safe-bottom,0px))]"
    >
      <div className="relative flex min-h-0 flex-1 overflow-hidden">
        {/* Desktop & Tablet Conversations Sidebar */}
        <aside className="hidden w-64 shrink-0 border-r border-zinc-200/80 bg-white/85 dark:border-zinc-800 dark:bg-zinc-900/75 md:flex md:flex-col lg:w-72">
          {sidebarContent}
        </aside>

        {/* Phone / Small Drawer Backdrop & Rail */}
        {mobileRailOpen && (
          <div className="absolute inset-0 z-30 flex md:hidden">
            <aside className="lo-float-in flex h-full w-72 max-w-[85vw] flex-col border-r border-zinc-200/90 bg-white shadow-2xl dark:border-zinc-800 dark:bg-zinc-900">
              {sidebarContent}
            </aside>
            <button
              type="button"
              aria-label="Close chats list"
              onClick={() => setMobileRailOpen(false)}
              className="flex-1 bg-zinc-950/35 backdrop-blur-[1px]"
            />
          </div>
        )}

        {/* Active Conversation Stage */}
        <div className="flex min-w-0 flex-1 flex-col bg-white/60 dark:bg-zinc-950/45">
          {/* Top Conversation Header */}
          <header className="flex shrink-0 items-center justify-between gap-2 border-b border-zinc-200/80 bg-white/90 px-3 py-2.5 dark:border-zinc-800 dark:bg-zinc-900/80 sm:px-5">
            <div className="flex min-w-0 flex-1 items-center gap-2">
              <button
                type="button"
                onClick={() => setMobileRailOpen(true)}
                aria-label="Open group chats list"
                title="Switch group conversation"
                className="lo-press relative flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 md:hidden"
              >
                <PanelLeft className="h-4 w-4" />
              </button>

              {activeGroup ? (
                <div className="flex min-w-0 items-center gap-2.5">
                  <span className="hidden h-8 w-8 shrink-0 items-center justify-center rounded-full bg-zinc-950 text-xs font-bold text-white dark:bg-zinc-100 dark:text-zinc-950 sm:flex">
                    {activeGroup.name.slice(0, 1).toUpperCase()}
                  </span>
                  <div className="min-w-0 leading-tight">
                    <h1 className="truncate text-sm font-bold tracking-tight text-zinc-950 dark:text-zinc-50">
                      {activeGroup.name}
                    </h1>
                    <p className="truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {activeGroup.members.length}{' '}
                      {activeGroup.members.length === 1 ? 'member' : 'members'}
                      {locations.length > 0 ? ` · ${locations.length} on map` : ''}
                    </p>
                  </div>
                </div>
              ) : (
                <div className="text-sm font-bold text-zinc-900 dark:text-zinc-100">
                  Messages
                </div>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {activeGroup && (
                <div className="flex items-center rounded-lg bg-zinc-100 p-0.5 text-[11px] font-semibold dark:bg-zinc-800">
                  <button
                    type="button"
                    onClick={() => setChatFilter('all')}
                    className={`lo-press rounded-md px-1.5 py-1 transition sm:px-2 ${
                      chatFilter === 'all'
                        ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    All
                  </button>
                  <button
                    type="button"
                    onClick={() => setChatFilter('media')}
                    className={`lo-press rounded-md px-1.5 py-1 transition sm:px-2 ${
                      chatFilter === 'media'
                        ? 'bg-zinc-950 text-white shadow-sm dark:bg-zinc-100 dark:text-zinc-950'
                        : 'text-zinc-600 hover:text-zinc-950 dark:text-zinc-400 dark:hover:text-zinc-100'
                    }`}
                  >
                    Media{mediaCount > 0 ? ` (${mediaCount})` : ''}
                  </button>
                </div>
              )}

              {activeGroup && activeGroup.myRole !== 'SPECTATOR' && (
                <button
                  type="button"
                  onClick={onOpenShareVideo}
                  title="Share location video moment"
                  aria-label="Share location video moment"
                  className="lo-press hidden h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700 sm:inline-flex"
                >
                  <Video className="h-3.5 w-3.5" />
                  <span className="hidden lg:inline">Moment</span>
                </button>
              )}

              <button
                type="button"
                onClick={onToggleChatAlerts}
                title={
                  chatAlertsEnabled
                    ? 'Mute sound and notification alerts'
                    : 'Unmute sound and notification alerts'
                }
                aria-label={chatAlertsEnabled ? 'Mute chat alerts' : 'Unmute chat alerts'}
                className="lo-press flex h-8 w-8 items-center justify-center rounded-lg border border-zinc-200 bg-white text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700"
              >
                {chatAlertsEnabled ? (
                  <Bell className="h-3.5 w-3.5" />
                ) : (
                  <BellOff className="h-3.5 w-3.5 text-zinc-400" />
                )}
              </button>

              <button
                type="button"
                onClick={onCollapseToInspector}
                title="Dock chat back into map Inspector"
                aria-label="Dock chat back into map Inspector"
                className="lo-press hidden h-8 items-center gap-1 rounded-lg border border-zinc-200 bg-white px-2.5 text-xs font-medium text-zinc-700 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200 dark:hover:bg-zinc-700 sm:inline-flex"
              >
                <Minimize2 className="h-3.5 w-3.5" />
                <span className="hidden lg:inline">Inspector</span>
              </button>

              <button
                type="button"
                onClick={onBackToMap}
                title="Return to map view"
                aria-label="Return to map view"
                className="lo-press inline-flex h-8 items-center gap-1 rounded-lg bg-zinc-950 px-2.5 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950 dark:hover:bg-zinc-200"
              >
                <MapPin className="h-3.5 w-3.5" />
                <span>Map</span>
              </button>
            </div>
          </header>

          {activeGroup ? (
            <GroupChatPanel
              variant="focus"
              chatFilter={chatFilter}
              sessionUserId={sessionUserId}
              activeGroup={activeGroup}
              messages={messages}
              messagesLoading={messagesLoading}
              readCursors={readCursors}
              chatMessagesById={chatMessagesById}
              chatDragOver={chatDragOver}
              setChatDragOver={setChatDragOver}
              chatInput={chatInput}
              setChatInput={setChatInput}
              pendingAttachments={pendingAttachments}
              setPendingAttachments={setPendingAttachments}
              uploadingAttachmentCount={uploadingAttachmentCount}
              chatAttachmentError={chatAttachmentError}
              voiceRecording={voiceRecording}
              voiceRecordMs={voiceRecordMs}
              voiceLevels={voiceLevels}
              chatAlertsEnabled={chatAlertsEnabled}
              browserNotifyPermission={browserNotifyPermission}
              chatBottomRef={chatBottomRef}
              chatFileInputRef={chatFileInputRef}
              onToggleChatAlerts={onToggleChatAlerts}
              onEnableBrowserNotifications={onEnableBrowserNotifications}
              onUploadFiles={onUploadFiles}
              onStartVoiceMemo={onStartVoiceMemo}
              onStopVoiceMemo={onStopVoiceMemo}
              onSendChat={onSendChat}
              onOpenLightbox={onOpenLightbox}
              onSelectSharedPlace={onSelectSharedPlace}
            />
          ) : (
            <div className="flex flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="flex h-12 w-12 items-center justify-center rounded-2xl bg-zinc-200/80 text-zinc-700 dark:bg-zinc-800 dark:text-zinc-200">
                <MessageSquare className="h-6 w-6" />
              </div>
              <div className="max-w-xs space-y-1">
                <h2 className="text-sm font-bold text-zinc-950 dark:text-zinc-50">
                  No Group Selected
                </h2>
                <p className="text-xs text-zinc-500 dark:text-zinc-400">
                  Create a group or join via an invite QR code to chat, share photos, voice memos, and map moments.
                </p>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setMobileRailOpen(true);
                    setShowInlineNewGroup(true);
                  }}
                  className="lo-press inline-flex items-center gap-1.5 rounded-lg bg-zinc-950 px-3 py-1.5 text-xs font-semibold text-white hover:bg-zinc-800 dark:bg-zinc-100 dark:text-zinc-950"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Create Group
                </button>
                <button
                  type="button"
                  onClick={onOpenJoinQr}
                  className="lo-press inline-flex items-center gap-1.5 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-xs font-semibold text-zinc-800 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-200"
                >
                  <QrCode className="h-3.5 w-3.5" />
                  Join with QR
                </button>
              </div>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
