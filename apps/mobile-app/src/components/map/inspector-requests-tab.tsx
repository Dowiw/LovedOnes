import React, { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { Bell, Check, Clock, MapPin, Send, X } from 'lucide-react-native';
import type {
  LocationBroadcast,
  LocationRequestItem,
  PlaceTransitionEvent,
} from '@loved-ones/shared';
import { APP_FONTS } from '../ui/fonts';
import type { MobileUiTokens } from '../ui/m3-tokens';

export interface InspectorRequestsTabProps {
  tokens: MobileUiTokens;
  myUserId: string | null;
  requests: readonly LocationRequestItem[];
  locations: readonly LocationBroadcast[];
  placeTransitions: readonly PlaceTransitionEvent[];
  loading: boolean;
  busyRequestId: string | null;
  sendingTargetId: string | null;
  onRespond: (
    requestId: string,
    action: 'accept' | 'decline',
    durationMinutes?: number,
  ) => void;
  onCreateRequest: (targetUserId: string) => void;
}

/**
 * Direct mobile port of web's Inspector `Requests / Alerts` tab:
 * - Incoming check-in requests with Accept (15m / 30m) & Decline
 * - Quick check-in request buttons for other group members
 * - Outgoing request status history + recent place arrival/departure events
 */
export function InspectorRequestsTab({
  tokens,
  myUserId,
  requests,
  locations,
  placeTransitions,
  loading,
  busyRequestId,
  sendingTargetId,
  onRespond,
  onCreateRequest,
}: InspectorRequestsTabProps) {
  const [selectedDuration, setSelectedDuration] = useState<15 | 30 | 60>(15);

  const incomingPending = requests.filter(
    (r) => r.targetUserId === myUserId && r.status === 'pending',
  );
  const otherRequests = requests.filter(
    (r) => !(r.targetUserId === myUserId && r.status === 'pending'),
  );
  const otherMembers = locations.filter((loc) => loc.userId !== myUserId);

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      {loading && requests.length === 0 ? (
        <View style={styles.loadingRow}>
          <ActivityIndicator size="small" color={tokens.palette.ink} />
          <Text style={[styles.hintText, { color: tokens.palette.inkMuted }]}>
            Loading check-in requests…
          </Text>
        </View>
      ) : null}

      {/* Incoming Pending Requests */}
      <View style={styles.section}>
        <View style={styles.sectionHeader}>
          <Bell size={12} color={tokens.palette.inkMuted} />
          <Text style={[styles.sectionTitle, { color: tokens.palette.inkMuted }]}>
            INCOMING CHECK-INS ({incomingPending.length})
          </Text>
        </View>

        {incomingPending.length === 0 ? (
          <Text style={[styles.emptyText, { color: tokens.palette.inkMuted }]}>
            No pending check-in requests right now.
          </Text>
        ) : (
          incomingPending.map((req) => {
            const busy = busyRequestId === req.id;
            return (
              <View
                key={req.id}
                style={[
                  styles.requestCard,
                  {
                    backgroundColor: tokens.rowBg,
                    borderColor: tokens.floatingBorder,
                    borderRadius: tokens.radius.card,
                  },
                ]}
              >
                <View style={styles.requestTop}>
                  <Text style={[styles.requestTitle, { color: tokens.palette.ink }]}>
                    {req.requesterUsername} asked to check in
                  </Text>
                  <View style={[styles.durPill, { backgroundColor: tokens.trackBg }]}>
                    <Clock size={10} color={tokens.palette.inkMuted} />
                    <Text style={[styles.durText, { color: tokens.palette.inkMuted }]}>
                      {req.suggestedDurationMinutes}m
                    </Text>
                  </View>
                </View>

                {req.message ? (
                  <Text style={[styles.requestMsg, { color: tokens.palette.inkSubtle }]}>
                    “{req.message}”
                  </Text>
                ) : null}

                <View style={styles.respondRow}>
                  <Pressable
                    disabled={busy}
                    onPress={() => onRespond(req.id, 'accept', selectedDuration)}
                    style={[
                      styles.acceptBtn,
                      {
                        backgroundColor: tokens.activeBg,
                        borderRadius: tokens.radius.control,
                        opacity: busy ? 0.5 : 1,
                      },
                    ]}
                  >
                    {busy ? (
                      <ActivityIndicator size="small" color={tokens.activeFg} />
                    ) : (
                      <Check size={13} color={tokens.activeFg} />
                    )}
                    <Text style={[styles.acceptBtnText, { color: tokens.activeFg }]}>
                      Share {selectedDuration}m
                    </Text>
                  </Pressable>

                  <Pressable
                    disabled={busy}
                    onPress={() =>
                      setSelectedDuration((d) => (d === 15 ? 30 : d === 30 ? 60 : 15))
                    }
                    style={[
                      styles.durationToggleBtn,
                      {
                        borderColor: tokens.palette.border,
                        backgroundColor: tokens.trackBg,
                        borderRadius: tokens.radius.control,
                      },
                    ]}
                  >
                    <Text style={[styles.durationToggleText, { color: tokens.palette.ink }]}>
                      {selectedDuration}m ▾
                    </Text>
                  </Pressable>

                  <Pressable
                    disabled={busy}
                    onPress={() => onRespond(req.id, 'decline')}
                    style={[
                      styles.declineBtn,
                      {
                        borderColor: tokens.palette.border,
                        borderRadius: tokens.radius.control,
                        opacity: busy ? 0.5 : 1,
                      },
                    ]}
                  >
                    <X size={13} color={tokens.palette.errorText} />
                  </Pressable>
                </View>
              </View>
            );
          })
        )}
      </View>

      {/* Request Check-In From Group Members */}
      {otherMembers.length > 0 && (
        <View style={[styles.section, styles.topRule, { borderTopColor: tokens.divider }]}>
          <Text style={[styles.sectionTitle, { color: tokens.palette.inkMuted }]}>
            REQUEST LIVE CHECK-IN
          </Text>
          <View style={styles.memberChips}>
            {otherMembers.map((loc) => {
              const sending = sendingTargetId === loc.userId;
              return (
                <Pressable
                  key={loc.userId}
                  disabled={Boolean(sendingTargetId)}
                  onPress={() => onCreateRequest(loc.userId)}
                  style={({ pressed }) => [
                    styles.memberReqChip,
                    {
                      borderColor: tokens.palette.border,
                      backgroundColor: pressed ? tokens.trackBg : tokens.rowBg,
                      borderRadius: tokens.radius.control,
                      opacity: sendingTargetId && !sending ? 0.5 : 1,
                    },
                  ]}
                >
                  {sending ? (
                    <ActivityIndicator size="small" color={tokens.palette.ink} />
                  ) : (
                    <Send size={11} color={tokens.palette.inkMuted} />
                  )}
                  <Text
                    numberOfLines={1}
                    style={[styles.memberReqName, { color: tokens.palette.ink }]}
                  >
                    {loc.username}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {/* Recent Place Alerts */}
      {placeTransitions.length > 0 && (
        <View style={[styles.section, styles.topRule, { borderTopColor: tokens.divider }]}>
          <View style={styles.sectionHeader}>
            <MapPin size={12} color={tokens.palette.inkMuted} />
            <Text style={[styles.sectionTitle, { color: tokens.palette.inkMuted }]}>
              RECENT PLACE ACTIVITY
            </Text>
          </View>
          {placeTransitions.slice(0, 6).map((evt, idx) => (
            <View
              key={evt.id ?? `${evt.userId}-${evt.placeId}-${evt.recordedAt}-${idx}`}
              style={[
                styles.activityRow,
                {
                  backgroundColor: tokens.rowBg,
                  borderColor: tokens.palette.border,
                  borderRadius: tokens.radius.control,
                },
              ]}
            >
              <Text numberOfLines={1} style={[styles.activityText, { color: tokens.palette.ink }]}>
                {evt.username}{' '}
                {evt.transition === 'enter' ? 'arrived at' : 'left'}{' '}
                {evt.placeName}
              </Text>
              <Text style={[styles.activityTime, { color: tokens.palette.inkMuted }]}>
                {new Date(evt.recordedAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </Text>
            </View>
          ))}
        </View>
      )}

      {/* Past / Outgoing Requests */}
      {otherRequests.length > 0 && (
        <View style={[styles.section, styles.topRule, { borderTopColor: tokens.divider }]}>
          <Text style={[styles.sectionTitle, { color: tokens.palette.inkMuted }]}>
            RECENT REQUESTS
          </Text>
          {otherRequests.slice(0, 6).map((req) => (
            <View
              key={req.id}
              style={[
                styles.activityRow,
                {
                  backgroundColor: tokens.rowBg,
                  borderColor: tokens.palette.border,
                  borderRadius: tokens.radius.control,
                },
              ]}
            >
              <Text numberOfLines={1} style={[styles.activityText, { color: tokens.palette.ink }]}>
                {req.requesterId === myUserId
                  ? `To ${req.targetUsername}`
                  : `From ${req.requesterUsername}`}
              </Text>
              <Text style={[styles.statusBadge, { color: tokens.palette.inkMuted }]}>
                {req.status}
              </Text>
            </View>
          ))}
        </View>
      )}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    maxHeight: 360,
  },
  content: {
    padding: 12,
    gap: 12,
  },
  loadingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  hintText: {
    fontSize: 12,
    fontFamily: APP_FONTS.regular,
  },
  section: {
    gap: 8,
  },
  topRule: {
    borderTopWidth: 1,
    paddingTop: 10,
  },
  sectionHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  sectionTitle: {
    fontSize: 10,
    fontFamily: APP_FONTS.semibold,
    letterSpacing: 0.6,
  },
  emptyText: {
    fontSize: 12,
    fontFamily: APP_FONTS.regular,
  },
  requestCard: {
    borderWidth: 1,
    padding: 10,
    gap: 8,
    borderCurve: 'continuous',
  },
  requestTop: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  requestTitle: {
    fontSize: 12,
    fontFamily: APP_FONTS.bold,
    flex: 1,
  },
  durPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 999,
  },
  durText: {
    fontSize: 10,
    fontFamily: APP_FONTS.monoMedium,
    fontVariant: ['tabular-nums'],
  },
  requestMsg: {
    fontSize: 12,
    fontStyle: 'italic',
  },
  respondRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  acceptBtn: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingVertical: 7,
    borderCurve: 'continuous',
  },
  acceptBtnText: {
    fontSize: 11,
    fontFamily: APP_FONTS.bold,
  },
  durationToggleBtn: {
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  durationToggleText: {
    fontSize: 11,
    fontFamily: APP_FONTS.monoMedium,
    fontVariant: ['tabular-nums'],
  },
  declineBtn: {
    width: 32,
    height: 32,
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
    borderCurve: 'continuous',
  },
  memberChips: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  memberReqChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  memberReqName: {
    fontSize: 11,
    fontFamily: APP_FONTS.semibold,
  },
  activityRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingHorizontal: 9,
    paddingVertical: 7,
    borderWidth: 1,
    borderCurve: 'continuous',
  },
  activityText: {
    fontSize: 11,
    fontFamily: APP_FONTS.medium,
    flex: 1,
  },
  activityTime: {
    fontSize: 10,
    fontFamily: APP_FONTS.mono,
    fontVariant: ['tabular-nums'],
  },
  statusBadge: {
    fontSize: 10,
    fontFamily: APP_FONTS.semibold,
  },
});
