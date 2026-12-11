import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  ChatMessage,
  GroupPlace,
  GroupRole,
  JwtUserPayload,
  LocationBroadcast,
  LocationPoint,
  LocationRequestItem,
  LocationVideoSnippet,
  PlaceTransitionEvent,
  PrivacyMode,
} from '@loved-ones/shared';
import { LocalDiskMediaStorage } from '../adapters/attachment-storage.js';
import { RealtimeBroadcaster, RealtimeModule, RealtimeStore } from '../domain/realtime-module.js';

const GROUP_EXACT = '11111111-1111-4111-8111-111111111111';
const GROUP_FUZZED = '22222222-2222-4222-8222-222222222222';
const GROUP_GHOST = '33333333-3333-4333-8333-333333333333';
const GROUP_SPECTATOR = '44444444-4444-4444-8444-444444444444';

const alice: JwtUserPayload = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  email: 'alice@example.com',
  username: 'Alice',
  role: 'USER',
  type: 'access',
};

const viewer: JwtUserPayload = {
  id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
  email: 'viewer@example.com',
  username: 'Viewer',
  role: 'USER',
  type: 'access',
};

describe('@loved-ones/realtime-service media storage & video snippet privacy', () => {
  it('stores, stats, byte-range reads, and deletes blobs safely in LocalDiskMediaStorage', async () => {
    const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'lo-media-test-'));
    try {
      const storage = new LocalDiskMediaStorage(tmpDir);
      const payload = new TextEncoder().encode('0123456789abcdef');
      await storage.put('attachments/g1/sample.txt', payload);

      expect(await storage.statSize('attachments/g1/sample.txt')).toBe(16);
      expect(await storage.computeUsageBytes()).toBe(16);

      const slice = await storage.read('attachments/g1/sample.txt', 4, 9);
      expect(slice).not.toBeNull();
      const chunks: Buffer[] = [];
      for await (const chunk of slice!.stream) {
        chunks.push(Buffer.from(chunk));
      }
      expect(Buffer.concat(chunks).toString('utf8')).toBe('456789');

      await expect(storage.put('../escape.txt', payload)).rejects.toThrow(/Invalid storage key/);

      await storage.delete('attachments/g1/sample.txt');
      expect(await storage.statSize('attachments/g1/sample.txt')).toBeNull();
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  });

  it('enforces EXACT/FUZZED/GHOST privacy, SPECTATOR guards, and owner deletion on location videos', async () => {
    const memberships: Array<{ userId: string; groupId: string; role: GroupRole; privacy: PrivacyMode }> = [
      { userId: alice.id, groupId: GROUP_EXACT, role: 'MEMBER', privacy: 'EXACT' },
      { userId: alice.id, groupId: GROUP_FUZZED, role: 'MEMBER', privacy: 'FUZZED' },
      { userId: alice.id, groupId: GROUP_GHOST, role: 'MEMBER', privacy: 'GHOST' },
      { userId: alice.id, groupId: GROUP_SPECTATOR, role: 'SPECTATOR', privacy: 'EXACT' },
      { userId: viewer.id, groupId: GROUP_EXACT, role: 'MEMBER', privacy: 'EXACT' },
      { userId: viewer.id, groupId: GROUP_FUZZED, role: 'MEMBER', privacy: 'EXACT' },
      { userId: viewer.id, groupId: GROUP_GHOST, role: 'MEMBER', privacy: 'EXACT' },
    ];
    const snippets: Array<LocationVideoSnippet & { storageKey: string }> = [];
    const createdBroadcasts: Array<{ groupId: string; snippet: LocationVideoSnippet }> = [];
    const deletedBroadcasts: Array<{ groupId: string; snippetId: string }> = [];
    const messages: ChatMessage[] = [];

    const store: RealtimeStore = {
      isGroupMember: async (uid, gid) =>
        memberships.some((m) => m.userId === uid && m.groupId === gid),
      listUserGroupIds: async (uid) =>
        memberships.filter((m) => m.userId === uid).map((m) => m.groupId),
      insertLocationBatch: async () => 0,
      listMembershipsForUser: async (uid) =>
        memberships.filter((m) => m.userId === uid).map(({ groupId, role, privacy }) => ({ groupId, role, privacy })),
      getGroupMembershipPrivacyInfo: async (uid, gid) => {
        const m = memberships.find((x) => x.userId === uid && x.groupId === gid);
        return m ? { role: m.role, privacy: m.privacy, effectivePrivacy: m.privacy, privacyOverrideUntil: null } : null;
      },
      getLatestUserLocation: async () => null,
      getLatestGroupLocations: async () => [],
      getGroupTrails: async () => [],
      getGroupMessages: async () => messages,
      insertChatMessage: async (groupId, senderId, senderUsername, content, attachmentIds) => {
        const msg: ChatMessage = {
          id: '55555555-5555-4555-8555-555555555555',
          groupId,
          senderId,
          senderUsername,
          content,
          attachments: (attachmentIds ?? []).map((id) => ({
            id,
            messageId: '55555555-5555-4555-8555-555555555555',
            groupId,
            uploaderId: senderId,
            kind: 'image',
            originalFilename: 'photo.jpg',
            mimeType: 'image/jpeg',
            byteSize: 512,
            sha256: 'abc',
            createdAt: '2026-12-01T10:00:00.000Z',
          })),
          createdAt: '2026-12-01T10:00:00.000Z',
        };
        messages.push(msg);
        return msg;
      },
      insertLocationVideoSnippet: async (input) => {
        const saved: LocationVideoSnippet & { storageKey: string } = {
          id: input.id ?? '66666666-6666-4666-8666-666666666666',
          userId: input.userId,
          username: 'Alice',
          latitude: input.latitude,
          longitude: input.longitude,
          isFuzzed: false,
          placeId: input.placeId ?? null,
          placeName: input.placeId ? 'Park' : null,
          locationLabel: input.locationLabel ?? null,
          caption: input.caption ?? null,
          mimeType: input.mimeType,
          byteSize: input.byteSize,
          durationMs: input.durationMs,
          recordedAt: input.recordedAt.toISOString(),
          createdAt: '2026-12-01T10:00:00.000Z',
          groupIds: [...input.groupIds],
          storageKey: input.storageKey,
        };
        snippets.push(saved);
        const { storageKey: _k, ...pub } = saved;
        return pub;
      },
      listGroupLocationVideoSnippets: async ({ groupId }) =>
        snippets
          .filter((s) => s.groupIds.includes(groupId))
          .map(({ storageKey: _k, ...pub }) => pub),
      deleteLocationVideoSnippet: async (snippetId) => {
        const idx = snippets.findIndex((s) => s.id === snippetId);
        if (idx === -1) return null;
        const [removed] = snippets.splice(idx, 1);
        return { storageKey: removed!.storageKey, groupIds: removed!.groupIds, userId: removed!.userId };
      },
      createLocationRequest: async () => ({} as LocationRequestItem),
      listLocationRequestsForUser: async () => [],
      respondToLocationRequest: async () => ({ request: {} as LocationRequestItem, privacyOverrideUntil: null }),
      createGroupPlace: async () => ({} as GroupPlace),
      listGroupPlaces: async () => [],
      deleteGroupPlace: async () => false,
      listRecentPlaceTransitions: async () => [],
      evaluatePlaceTransitions: async () => [] as PlaceTransitionEvent[],
    };

    const broadcaster: RealtimeBroadcaster = {
      broadcastLocation: (_gid: string, _u: LocationBroadcast) => {},
      broadcastChatMessage: () => {},
      broadcastLocationRequest: () => {},
      broadcastLocationRequestResponse: () => {},
      broadcastPlaceTransition: () => {},
      broadcastPlacesUpdated: () => {},
      broadcastLocationVideoCreated: (groupId, snippet) => {
        createdBroadcasts.push({ groupId, snippet });
      },
      broadcastLocationVideoDeleted: (groupId, snippetId) => {
        deletedBroadcasts.push({ groupId, snippetId });
      },
    };

    const mod = new RealtimeModule({ store, broadcaster });

    // Attachment-only chat message succeeds
    const attMsg = await mod.sendChatMessage(alice, {
      groupId: GROUP_EXACT,
      content: '',
      attachmentIds: ['77777777-7777-4777-8777-777777777777'],
    });
    expect(attMsg.attachments).toHaveLength(1);

    // Null Island rejected
    await expect(
      mod.createLocationVideoSnippet(
        alice,
        { latitude: 0, longitude: 0, durationMs: 5000, groupIds: [GROUP_EXACT] },
        { storageKey: 'v1', mimeType: 'video/mp4', byteSize: 100, sha256: 'x' },
      ),
    ).rejects.toThrow(/Null Island/);

    // Spectator group rejected
    await expect(
      mod.createLocationVideoSnippet(
        alice,
        { latitude: 52.52, longitude: 13.4, durationMs: 5000, groupIds: [GROUP_SPECTATOR] },
        { storageKey: 'v1', mimeType: 'video/mp4', byteSize: 100, sha256: 'x' },
      ),
    ).rejects.toThrow(/Spectators/);

    // Multi-group creation broadcasts exact to GROUP_EXACT, fuzzed to GROUP_FUZZED, nothing to GROUP_GHOST
    const created = await mod.createLocationVideoSnippet(
      alice,
      {
        latitude: 52.52,
        longitude: 13.405,
        placeId: '88888888-8888-4888-8888-888888888888',
        locationLabel: 'Alexanderplatz',
        caption: 'Hi!',
        durationMs: 9000,
        groupIds: [GROUP_EXACT, GROUP_FUZZED, GROUP_GHOST],
      },
      { storageKey: 'videos/a/v1.mp4', mimeType: 'video/mp4', byteSize: 4096, sha256: 'hash' },
    );

    expect(createdBroadcasts.map((b) => b.groupId)).toEqual([GROUP_EXACT, GROUP_FUZZED]);
    const fuzzedBroadcast = createdBroadcasts.find((b) => b.groupId === GROUP_FUZZED)!.snippet;
    expect(fuzzedBroadcast.isFuzzed).toBe(true);
    expect(fuzzedBroadcast.placeId).toBeNull();
    expect(fuzzedBroadcast.locationLabel).toBe('~1 km zone');

    // Viewer lists snippets across groups
    expect(await mod.listGroupLocationVideoSnippets(viewer, GROUP_GHOST)).toEqual([]);
    const fuzzedList = await mod.listGroupLocationVideoSnippets(viewer, GROUP_FUZZED);
    expect(fuzzedList).toHaveLength(1);
    expect(fuzzedList[0]!.isFuzzed).toBe(true);
    expect(fuzzedList[0]!.locationLabel).toBe('~1 km zone');

    // Owner still sees their own snippet in GHOST group
    const ownerGhostList = await mod.listGroupLocationVideoSnippets(alice, GROUP_GHOST);
    expect(ownerGhostList).toHaveLength(1);
    expect(ownerGhostList[0]!.isFuzzed).toBe(false);

    // Stream guard blocks viewer in GHOST group, allows in FUZZED/EXACT, allows owner in GHOST
    expect(await mod.canStreamSnippetInGroup(viewer, GROUP_GHOST, alice.id)).toBe(false);
    expect(await mod.canStreamSnippetInGroup(alice, GROUP_GHOST, alice.id)).toBe(true);
    expect(await mod.canStreamSnippetInGroup(viewer, GROUP_FUZZED, alice.id)).toBe(true);

    // Non-owner cannot delete
    await expect(mod.deleteLocationVideoSnippet(viewer, created.id, alice.id)).rejects.toThrow(/own/);

    // Owner deletes & broadcasts deletion to all shared groups
    const delRes = await mod.deleteLocationVideoSnippet(alice, created.id, alice.id);
    expect(delRes.storageKey).toBe('videos/a/v1.mp4');
    expect(deletedBroadcasts).toHaveLength(3);
  });
});
