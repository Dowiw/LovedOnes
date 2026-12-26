export type CrayonStrokeTone = 'coral' | 'amber' | 'sky' | 'emerald' | 'link';

export interface CrayonStrokeSpec {
  d: string;
  tone: CrayonStrokeTone;
  width: number;
  opacity: number;
}

export interface CrayonDotSpec {
  cx: number;
  cy: number;
  r: number;
  tone: CrayonStrokeTone;
  opacity: number;
}

export interface BrandCrayonArtwork {
  viewBox: string;
  strokes: CrayonStrokeSpec[];
  dots: CrayonDotSpec[];
}

export const BRAND_CRAYON_PALETTE = {
  light: {
    coral: '#e11d48',
    amber: '#d97706',
    sky: '#0284c7',
    emerald: '#059669',
    link: '#27272a',
  },
  dark: {
    coral: '#fb7185',
    amber: '#fbbf24',
    sky: '#38bdf8',
    emerald: '#34d399',
    link: '#e4e4e7',
  },
} as const;

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function fmt(n: number): string {
  return n.toFixed(2);
}

function buildWobblyPolyline(
  pts: ReadonlyArray<[number, number]>,
  rng: () => number,
  closed: boolean,
  jitter: number,
): string {
  const list = closed ? [...pts, pts[0]!] : pts;
  const parts: string[] = [];
  for (let i = 0; i < list.length - 1; i++) {
    const [x0, y0] = list[i]!;
    const [x1, y1] = list[i + 1]!;
    const mx = (x0 + x1) / 2 + (rng() - 0.5) * jitter;
    const my = (y0 + y1) / 2 + (rng() - 0.5) * jitter;
    if (i === 0) {
      parts.push(`M ${fmt(x0)} ${fmt(y0)}`);
    }
    parts.push(`Q ${fmt(mx)} ${fmt(my)} ${fmt(x1)} ${fmt(y1)}`);
  }
  return parts.join(' ');
}

function buildWobblyCirclePts(
  cx: number,
  cy: number,
  r: number,
  rng: () => number,
  segments = 14,
): Array<[number, number]> {
  const pts: Array<[number, number]> = [];
  for (let i = 0; i < segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const wob = r * (0.94 + rng() * 0.12);
    pts.push([cx + Math.cos(a) * wob, cy + Math.sin(a) * wob]);
  }
  return pts;
}

function addDualCrayonPath(
  strokes: CrayonStrokeSpec[],
  pts: ReadonlyArray<[number, number]>,
  tone: CrayonStrokeTone,
  width: number,
  rng: () => number,
  closed = false,
  passes = 2,
): void {
  for (let p = 0; p < passes; p++) {
    const offset = (p === 0 ? 0 : 0.75) * (width / 4.2);
    const shifted =
      p === 0
        ? pts
        : pts.map<[number, number]>(([x, y]) => [
            x + (rng() - 0.5) * offset * 2,
            y + (rng() - 0.5) * offset * 2,
          ]);
    strokes.push({
      d: buildWobblyPolyline(shifted, rng, closed, 0.9 + p * 0.55),
      tone,
      width: p === 0 ? width : width * 0.62,
      opacity: p === 0 ? 0.92 : 0.42,
    });
  }
}

function addKidFigure(
  strokes: CrayonStrokeSpec[],
  dots: CrayonDotSpec[],
  x: number,
  headY: number,
  headR: number,
  bodyH: number,
  legH: number,
  tone: CrayonStrokeTone,
  lw: number,
  rng: () => number,
  opts: { dress?: boolean; tuft?: boolean },
): { leftShoulder: [number, number]; rightShoulder: [number, number] } {
  // Wobbly crayon head
  addDualCrayonPath(strokes, buildWobblyCirclePts(x, headY, headR, rng), tone, lw, rng, true, 2);

  // Dot eyes
  dots.push({
    cx: x - headR * 0.34,
    cy: headY - headR * 0.1,
    r: lw * 0.46,
    tone,
    opacity: 0.94,
  });
  dots.push({
    cx: x + headR * 0.34,
    cy: headY - headR * 0.1,
    r: lw * 0.46,
    tone,
    opacity: 0.94,
  });

  // Smile
  const smilePts: Array<[number, number]> = [];
  for (let i = 0; i <= 6; i++) {
    const t = i / 6;
    smilePts.push([
      x - headR * 0.34 + headR * 0.68 * t,
      headY + headR * 0.2 + Math.sin(t * Math.PI) * headR * 0.34,
    ]);
  }
  addDualCrayonPath(strokes, smilePts, tone, lw * 0.72, rng, false, 2);

  // Playful little hair tuft
  if (opts.tuft) {
    addDualCrayonPath(
      strokes,
      [
        [x - 1.5, headY - headR],
        [x - 4.8, headY - headR - headR * 0.44],
      ],
      tone,
      lw * 0.68,
      rng,
      false,
      1,
    );
    addDualCrayonPath(
      strokes,
      [
        [x + 1.2, headY - headR],
        [x + 4.4, headY - headR - headR * 0.48],
      ],
      tone,
      lw * 0.68,
      rng,
      false,
      1,
    );
  }

  // Body or triangle dress
  const neckY = headY + headR;
  const hipY = neckY + bodyH;
  if (opts.dress) {
    addDualCrayonPath(
      strokes,
      [
        [x, neckY + 1],
        [x - headR * 1.15, hipY],
        [x + headR * 1.15, hipY],
      ],
      tone,
      lw,
      rng,
      true,
      2,
    );
  } else {
    addDualCrayonPath(
      strokes,
      [
        [x, neckY],
        [x + (rng() - 0.5) * 2.2, hipY],
      ],
      tone,
      lw,
      rng,
      false,
      2,
    );
  }

  // Legs
  const legSpread = headR * 0.68;
  addDualCrayonPath(
    strokes,
    [
      [x - (opts.dress ? legSpread * 0.45 : 0), hipY],
      [x - legSpread, hipY + legH],
    ],
    tone,
    lw,
    rng,
    false,
    2,
  );
  addDualCrayonPath(
    strokes,
    [
      [x + (opts.dress ? legSpread * 0.45 : 0), hipY],
      [x + legSpread, hipY + legH],
    ],
    tone,
    lw,
    rng,
    false,
    2,
  );

  return {
    leftShoulder: [x - (opts.dress ? headR * 0.25 : 0), neckY + bodyH * 0.22],
    rightShoulder: [x + (opts.dress ? headR * 0.25 : 0), neckY + bodyH * 0.22],
  };
}

function buildBrandCrayonArtwork(): BrandCrayonArtwork {
  const size = 160;
  const rng = mulberry32(108);
  const lw = 4.6;
  const strokes: CrayonStrokeSpec[] = [];
  const dots: CrayonDotSpec[] = [];

  const p1 = addKidFigure(
    strokes,
    dots,
    size * 0.18,
    size * 0.39,
    size * 0.078,
    size * 0.19,
    size * 0.16,
    'coral',
    lw,
    rng,
    { dress: true },
  );
  const p2 = addKidFigure(
    strokes,
    dots,
    size * 0.39,
    size * 0.32,
    size * 0.082,
    size * 0.21,
    size * 0.17,
    'amber',
    lw,
    rng,
    { tuft: true },
  );
  const p3 = addKidFigure(
    strokes,
    dots,
    size * 0.61,
    size * 0.33,
    size * 0.082,
    size * 0.20,
    size * 0.17,
    'sky',
    lw,
    rng,
    { dress: true },
  );
  const p4 = addKidFigure(
    strokes,
    dots,
    size * 0.82,
    size * 0.40,
    size * 0.078,
    size * 0.18,
    size * 0.16,
    'emerald',
    lw,
    rng,
    { tuft: true },
  );

  // Hand-linked arms
  addDualCrayonPath(strokes, [p1.rightShoulder, [size * 0.285, size * 0.54], p2.leftShoulder], 'link', lw * 0.72, rng, false, 2);
  addDualCrayonPath(strokes, [p2.rightShoulder, [size * 0.50, size * 0.48], p3.leftShoulder], 'link', lw * 0.72, rng, false, 2);
  addDualCrayonPath(strokes, [p3.rightShoulder, [size * 0.715, size * 0.54], p4.leftShoulder], 'link', lw * 0.72, rng, false, 2);

  // Gentle curved ground arc
  addDualCrayonPath(
    strokes,
    [
      [size * 0.1, size * 0.8],
      [size * 0.5, size * 0.74],
      [size * 0.9, size * 0.8],
    ],
    'link',
    lw * 0.56,
    rng,
    false,
    1,
  );

  return {
    viewBox: '0 22 160 116',
    strokes,
    dots,
  };
}

/**
 * Deterministic vector artwork for the LovedOnes child-drawn "Colorful Friends" crayon mark.
 * Shared across web (`svg`) and mobile (`react-native-svg`) for consistent identity.
 */
export const LOVED_ONES_CRAYON_MARK: BrandCrayonArtwork = buildBrandCrayonArtwork();
