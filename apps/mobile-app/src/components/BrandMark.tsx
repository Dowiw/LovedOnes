import React from 'react';
import Svg, { Circle, G, Path } from 'react-native-svg';
import {
  BRAND_CRAYON_PALETTE,
  LOVED_ONES_CRAYON_MARK,
} from '@loved-ones/shared';

interface BrandMarkProps {
  width?: number;
  height?: number;
  scheme?: 'light' | 'dark';
}

/**
 * Shared child-drawn "Colorful Friends" crayon brand mark rendered via react-native-svg.
 */
export function BrandMark({
  width = 160,
  height = 116,
  scheme = 'light',
}: BrandMarkProps) {
  const colors = BRAND_CRAYON_PALETTE[scheme];

  return (
    <Svg
      width={width}
      height={height}
      viewBox={LOVED_ONES_CRAYON_MARK.viewBox}
      fill="none"
      accessibilityLabel="LovedOnes colorful friends crayon drawing"
    >
      <G>
        {LOVED_ONES_CRAYON_MARK.strokes.map((s, idx) => (
          <Path
            key={`s-${idx}`}
            d={s.d}
            stroke={colors[s.tone]}
            strokeWidth={s.width}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={s.opacity}
          />
        ))}
        {LOVED_ONES_CRAYON_MARK.dots.map((d, idx) => (
          <Circle
            key={`d-${idx}`}
            cx={d.cx}
            cy={d.cy}
            r={d.r}
            fill={colors[d.tone]}
            fillOpacity={d.opacity}
          />
        ))}
      </G>
    </Svg>
  );
}
