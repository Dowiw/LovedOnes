import type { SVGProps } from 'react';
import {
  BRAND_CRAYON_PALETTE,
  LOVED_ONES_CRAYON_MARK,
  type CrayonStrokeTone,
} from '@loved-ones/shared';

const LIGHT_CLASS: Record<CrayonStrokeTone, string> = {
  coral: 'text-[#e11d48] dark:text-[#fb7185]',
  amber: 'text-[#d97706] dark:text-[#fbbf24]',
  sky: 'text-[#0284c7] dark:text-[#38bdf8]',
  emerald: 'text-[#059669] dark:text-[#34d399]',
  link: 'text-[#27272a] dark:text-[#e4e4e7]',
};

interface BrandMarkProps extends SVGProps<SVGSVGElement> {
  /** Override theme colors explicitly (e.g. when placed on a fixed light/dark surface). */
  tone?: 'auto' | 'light' | 'dark';
  /** Add subtle SVG paper-tooth crayon displacement when rendered large. */
  textured?: boolean;
}

export function BrandMark({
  className = 'h-6 w-8',
  tone = 'auto',
  textured = false,
  ...props
}: BrandMarkProps) {
  const filterId = textured ? 'lo-brand-crayon-tooth' : undefined;

  return (
    <svg
      viewBox={LOVED_ONES_CRAYON_MARK.viewBox}
      fill="none"
      aria-hidden="true"
      className={className}
      {...props}
    >
      {textured && (
        <defs>
          <filter id={filterId} x="-6%" y="-6%" width="112%" height="112%">
            <feTurbulence
              type="fractalNoise"
              baseFrequency="0.65"
              numOctaves="2"
              seed="11"
              result="noise"
            />
            <feDisplacementMap
              in="SourceGraphic"
              in2="noise"
              scale="1.85"
              xChannelSelector="R"
              yChannelSelector="G"
            />
          </filter>
        </defs>
      )}
      <g filter={filterId ? `url(#${filterId})` : undefined}>
        {LOVED_ONES_CRAYON_MARK.strokes.map((s, idx) => (
          <path
            key={`s-${idx}`}
            d={s.d}
            stroke={tone === 'auto' ? 'currentColor' : BRAND_CRAYON_PALETTE[tone][s.tone]}
            strokeWidth={s.width}
            strokeLinecap="round"
            strokeLinejoin="round"
            strokeOpacity={s.opacity}
            className={tone === 'auto' ? LIGHT_CLASS[s.tone] : undefined}
          />
        ))}
        {LOVED_ONES_CRAYON_MARK.dots.map((d, idx) => (
          <circle
            key={`d-${idx}`}
            cx={d.cx}
            cy={d.cy}
            r={d.r}
            fill={tone === 'auto' ? 'currentColor' : BRAND_CRAYON_PALETTE[tone][d.tone]}
            fillOpacity={d.opacity}
            className={tone === 'auto' ? LIGHT_CLASS[d.tone] : undefined}
          />
        ))}
      </g>
    </svg>
  );
}
