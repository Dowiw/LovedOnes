import React, { useEffect, useRef, useState } from 'react';
import {
  Animated,
  Easing,
  type StyleProp,
  type ViewStyle,
} from 'react-native';

/** Matches web `globals.css` `cubic-bezier(0.22, 1, 0.36, 1)` ease-out curve. */
export const MOTION_EASE_OUT = Easing.bezier(0.22, 1, 0.36, 1);
export const MOTION_EASE_IN = Easing.bezier(0.4, 0, 1, 1);

export type PresenceVariant =
  | 'float-up'
  | 'float-down'
  | 'sheet'
  | 'slide-left'
  | 'fade'
  | 'pill';

export interface AnimatedPresenceProps {
  visible: boolean;
  variant?: PresenceVariant;
  reducedMotion?: boolean;
  enterDurationMs?: number;
  exitDurationMs?: number;
  style?: StyleProp<ViewStyle>;
  pointerEvents?: 'auto' | 'none' | 'box-none' | 'box-only';
  children: React.ReactNode;
}

/**
 * Smooth GPU-accelerated mount/unmount wrapper for floating popovers, sheets,
 * card strips, sidebars, and overlays (mirrors web `.lo-float-in` & `.lo-feedback-in`).
 */
export function AnimatedPresence({
  visible,
  variant = 'float-up',
  reducedMotion = false,
  enterDurationMs = 170,
  exitDurationMs = 120,
  style,
  pointerEvents,
  children,
}: AnimatedPresenceProps) {
  const [rendered, setRendered] = useState(visible);
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    if (visible) {
      if (!rendered) {
        setRendered(true);
      }
      if (reducedMotion) {
        progress.setValue(1);
        return;
      }
      progress.stopAnimation();
      Animated.timing(progress, {
        toValue: 1,
        duration: enterDurationMs,
        easing: MOTION_EASE_OUT,
        useNativeDriver: true,
      }).start();
    } else if (rendered) {
      if (reducedMotion) {
        progress.setValue(0);
        setRendered(false);
        return;
      }
      progress.stopAnimation();
      Animated.timing(progress, {
        toValue: 0,
        duration: exitDurationMs,
        easing: MOTION_EASE_IN,
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) {
          setRendered(false);
        }
      });
    }
  }, [visible, rendered, reducedMotion, enterDurationMs, exitDurationMs, progress]);

  if (!rendered) return null;

  const translateY =
    variant === 'float-up'
      ? progress.interpolate({ inputRange: [0, 1], outputRange: [12, 0] })
      : variant === 'float-down'
        ? progress.interpolate({ inputRange: [0, 1], outputRange: [-10, 0] })
        : variant === 'sheet'
          ? progress.interpolate({ inputRange: [0, 1], outputRange: [26, 0] })
          : variant === 'pill'
            ? progress.interpolate({ inputRange: [0, 1], outputRange: [6, 0] })
            : 0;

  const translateX =
    variant === 'slide-left'
      ? progress.interpolate({ inputRange: [0, 1], outputRange: [-28, 0] })
      : 0;

  const scale =
    variant === 'fade' || variant === 'slide-left'
      ? 1
      : variant === 'pill'
        ? progress.interpolate({ inputRange: [0, 1], outputRange: [0.92, 1] })
        : progress.interpolate({ inputRange: [0, 1], outputRange: [0.96, 1] });

  const transform: Array<Record<string, unknown>> = [];
  if (translateX !== 0) transform.push({ translateX });
  if (translateY !== 0) transform.push({ translateY });
  if (scale !== 1) transform.push({ scale });

  return (
    <Animated.View
      pointerEvents={pointerEvents ?? (visible ? 'auto' : 'none')}
      style={[
        style,
        {
          opacity: progress,
          transform: transform as Animated.WithAnimatedValue<ViewStyle>['transform'],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}

/**
 * Mirrors web `.lo-tab-enter` for smooth content swaps inside popovers/tabs.
 */
export function AnimatedContentSwap({
  swapKey,
  reducedMotion = false,
  style,
  children,
}: {
  swapKey: string;
  reducedMotion?: boolean;
  style?: StyleProp<ViewStyle>;
  children: React.ReactNode;
}) {
  const progress = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (reducedMotion) {
      progress.setValue(1);
      return;
    }
    progress.stopAnimation();
    progress.setValue(0);
    Animated.timing(progress, {
      toValue: 1,
      duration: 140,
      easing: MOTION_EASE_OUT,
      useNativeDriver: true,
    }).start();
  }, [swapKey, reducedMotion, progress]);

  const translateY = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [6, 0],
  });

  return (
    <Animated.View
      style={[
        style,
        {
          opacity: progress,
          transform: [{ translateY }],
        },
      ]}
    >
      {children}
    </Animated.View>
  );
}
