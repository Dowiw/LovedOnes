import React, { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useVideoPlayer, VideoView } from 'expo-video';
import { Play } from 'lucide-react-native';
import { APP_FONTS } from './ui/fonts';

export interface MobileChatVideoCardProps {
  uri: string;
  accessToken: string;
  durationMs?: number | null;
  width?: number;
  height?: number;
  onOpenFullscreen: () => void;
}

function formatVideoDuration(ms?: number | null): string | null {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms <= 0) return null;
  const totalSec = Math.max(1, Math.round(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}

/**
 * Frameless inline chat video preview using `expo-video`:
 * - Pauses at frame 0 so the real video thumbnail renders immediately.
 * - Single tap toggles inline play / pause (with audio).
 * - Double tap pauses inline playback and opens fullscreen.
 */
export function MobileChatVideoCard({
  uri,
  accessToken,
  durationMs,
  width = 220,
  height = 165,
  onOpenFullscreen,
}: MobileChatVideoCardProps) {
  const [isPlaying, setIsPlaying] = useState(false);
  const lastTapAtRef = useRef<number>(0);
  const singleTapTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const player = useVideoPlayer(
    {
      uri,
      headers: { Authorization: `Bearer ${accessToken}` },
    },
    (p) => {
      p.loop = false;
      p.muted = false;
      p.pause();
    },
  );

  useEffect(() => {
    const playingSub = player.addListener('playingChange', (ev) => {
      setIsPlaying(ev.isPlaying);
    });
    const endSub = player.addListener('playToEnd', () => {
      setIsPlaying(false);
      try {
        player.currentTime = 0;
        player.pause();
      } catch {
        // ignore player reset errors on unmount
      }
    });
    return () => {
      playingSub.remove();
      endSub.remove();
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
    };
  }, [player]);

  const handlePress = () => {
    const now = Date.now();
    if (now - lastTapAtRef.current < 270) {
      lastTapAtRef.current = 0;
      if (singleTapTimerRef.current) {
        clearTimeout(singleTapTimerRef.current);
        singleTapTimerRef.current = null;
      }
      try {
        player.pause();
      } catch {
        // ignore
      }
      onOpenFullscreen();
      return;
    }

    lastTapAtRef.current = now;
    if (singleTapTimerRef.current) {
      clearTimeout(singleTapTimerRef.current);
    }
    singleTapTimerRef.current = setTimeout(() => {
      singleTapTimerRef.current = null;
      try {
        if (player.playing) {
          player.pause();
        } else {
          player.play();
        }
      } catch {
        // ignore
      }
    }, 260);
  };

  const durLabel = formatVideoDuration(durationMs);

  return (
    <View style={[styles.wrap, { width, height }]}>
      <VideoView
        player={player}
        style={StyleSheet.absoluteFill}
        nativeControls={false}
        contentFit="cover"
      />
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={
          isPlaying
            ? 'Pause video. Double tap for fullscreen.'
            : 'Play video. Double tap for fullscreen.'
        }
        style={StyleSheet.absoluteFill}
        onPress={handlePress}
      >
        {!isPlaying && (
          <View style={styles.overlayCenter} pointerEvents="none">
            <View style={styles.playBadge}>
              <Play size={18} color="#ffffff" fill="#ffffff" strokeWidth={2} />
            </View>
          </View>
        )}
        {!isPlaying && durLabel && (
          <View style={styles.durationChip} pointerEvents="none">
            <Text style={styles.durationText}>{durLabel}</Text>
          </View>
        )}
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    overflow: 'hidden',
    backgroundColor: '#18181b',
  },
  overlayCenter: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'rgba(9, 9, 11, 0.16)',
  },
  playBadge: {
    width: 44,
    height: 44,
    borderRadius: 999,
    alignItems: 'center',
    justifyContent: 'center',
    paddingLeft: 2,
    backgroundColor: 'rgba(9, 9, 11, 0.56)',
  },
  durationChip: {
    position: 'absolute',
    right: 8,
    bottom: 8,
    borderRadius: 999,
    paddingHorizontal: 7,
    paddingVertical: 2,
    backgroundColor: 'rgba(9, 9, 11, 0.62)',
  },
  durationText: {
    color: '#ffffff',
    fontSize: 10,
    fontFamily: APP_FONTS.mono,
  },
});
