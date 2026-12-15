import type maplibregl from 'maplibre-gl';
import {
  findClusterByMemberKeys,
  isSafeAvatarUrl,
  isSafeHexColor,
  type MapClusterGroup,
  type MapClusterItemKind,
  type SpiderfyOffset,
} from '@loved-ones/shared';

export const SPIDERFY_HOVER_OPEN_DELAY_MS = 120;
export const SPIDERFY_HOVER_CLOSE_GRACE_MS = 240;
export const VIDEO_BOTTOM_ANCHOR_CENTER_OFFSET_Y = 22;

export interface ExpandedClusterState {
  clusterId: string;
  memberKeys: Set<string>;
  pinned: boolean;
}

export interface SpiderfyPlanResult {
  expandedCluster: MapClusterGroup | null;
  nextExpandedState: ExpandedClusterState | null;
  collapsedClusters: MapClusterGroup[];
  singletons: MapClusterGroup[];
  autoRevealHandled: boolean;
}

/**
 * Resolves which cluster (if any) should fan out into a spiderfy ring,
 * keeping an active hover/pinned cluster open across small GPS updates and
 * automatically revealing newly selected sidebar items or active Moments.
 */
export function resolveSpiderfyPlan(
  clusters: readonly MapClusterGroup[],
  currentExpanded: ExpandedClusterState | null,
  autoRevealKey: string | null,
): SpiderfyPlanResult {
  let nextExpanded: ExpandedClusterState | null = null;
  let expandedCluster: MapClusterGroup | null = null;
  let autoRevealHandled = false;

  if (autoRevealKey) {
    const targetCluster = clusters.find(
      (c) => c.items.some((item) => item.key === autoRevealKey),
    );
    if (targetCluster) {
      autoRevealHandled = true;
      if (targetCluster.isCluster) {
        expandedCluster = targetCluster;
        nextExpanded = {
          clusterId: targetCluster.clusterId,
          memberKeys: new Set(targetCluster.items.map((i) => i.key)),
          pinned: true,
        };
      }
    }
  }

  if (!expandedCluster && currentExpanded && !autoRevealHandled) {
    const matched = findClusterByMemberKeys(clusters, currentExpanded.memberKeys);
    if (matched) {
      expandedCluster = matched;
      nextExpanded = {
        clusterId: matched.clusterId,
        memberKeys: new Set(matched.items.map((i) => i.key)),
        pinned: currentExpanded.pinned,
      };
    }
  }

  const collapsedClusters: MapClusterGroup[] = [];
  const singletons: MapClusterGroup[] = [];

  for (const group of clusters) {
    if (!group.isCluster) {
      singletons.push(group);
    } else if (expandedCluster && group.clusterId === expandedCluster.clusterId) {
      continue;
    } else {
      collapsedClusters.push(group);
    }
  }

  return {
    expandedCluster,
    nextExpandedState: nextExpanded,
    collapsedClusters,
    singletons,
    autoRevealHandled,
  };
}

/**
 * Computes MapLibre marker `setOffset` coordinates so every marker kind centers
 * cleanly on the spoke tip `(offset.x, offset.y)` (compensating for `anchor: 'bottom'`
 * on video snippet markers).
 */
export function computeMarkerOffsetForSpiderfy(
  kind: MapClusterItemKind,
  offset: Pick<SpiderfyOffset, 'x' | 'y'>,
): [number, number] {
  if (kind === 'video') {
    return [offset.x, offset.y + VIDEO_BOTTOM_ANCHOR_CENTER_OFFSET_Y];
  }
  return [offset.x, offset.y];
}

/**
 * Shifts a MapLibre Popup's pixel offset along with a spiderfied marker so
 * clicking a fanned-out Place or Member opens its popup directly above that pin.
 */
export function computePopupOffsetForSpiderfy(
  baseOffsetPx: number,
  dx: number,
  dy: number,
): maplibregl.Offset {
  const diag = Math.round(baseOffsetPx / Math.SQRT2);
  return {
    center: [dx, dy],
    top: [dx, dy + baseOffsetPx],
    bottom: [dx, dy - baseOffsetPx],
    left: [dx + baseOffsetPx, dy],
    right: [dx - baseOffsetPx, dy],
    'top-left': [dx + diag, dy + diag],
    'top-right': [dx - diag, dy + diag],
    'bottom-left': [dx + diag, dy - diag],
    'bottom-right': [dx - diag, dy - diag],
  };
}

export interface ClusterPillHandlers {
  onHoverEnter: (cluster: MapClusterGroup) => void;
  onHoverLeave: (cluster: MapClusterGroup) => void;
  onClick: (cluster: MapClusterGroup) => void;
}

export interface SpiderfyHubHandlers {
  onHubHoverEnter: () => void;
  onHubHoverLeave: () => void;
  onCollapse: (cluster: MapClusterGroup) => void;
}

/**
 * Builds the collapsed stack pill marker element showing up to 3 overlapping
 * mini-previews (member avatar/dot, Place geofence dot, video tile), primary label,
 * and `+N` badge.
 */
export function createCollapsedClusterElement(
  cluster: MapClusterGroup,
  handlers: ClusterPillHandlers,
): HTMLDivElement {
  // Keep `position: absolute` (no Tailwind `relative`) and no animated `transform` on the root
  // MapLibre marker element so `translate(-50%, -50%) translate(x, y)` never shifts off-anchor.
  const root = document.createElement('div');
  root.className = 'cursor-pointer select-none';
  root.style.zIndex = '25';

  const btn = document.createElement('button');
  btn.type = 'button';
  btn.setAttribute('data-lo-marker', 'cluster');
  btn.setAttribute('data-lo-cluster-pill', '1');
  btn.setAttribute('aria-label', cluster.summary.ariaLabel);
  btn.title = `${cluster.summary.ariaLabel} — click or hover to spread`;
  btn.className =
    'lo-cluster-pill-in group relative flex max-w-[200px] sm:max-w-[235px] items-center gap-1.5 rounded-full border border-zinc-200/95 bg-white/95 py-1 pl-1 pr-1.5 text-zinc-950 shadow-[0_10px_26px_rgba(9,9,11,0.22)] backdrop-blur-xl transition-transform duration-150 ease-out hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-50';

  const stack = document.createElement('div');
  stack.className = 'flex shrink-0 items-center -space-x-1.5';

  for (const preview of cluster.summary.previewItems) {
    if (preview.kind === 'member') {
      const chip = document.createElement('span');
      chip.className =
        'relative flex h-5 w-5 items-center justify-center overflow-hidden rounded-full border-[1.5px] border-white bg-zinc-900 text-[9px] font-bold text-white shadow-sm dark:border-zinc-900';
      const safeColor = isSafeHexColor(preview.previewColor) ? preview.previewColor : '#10b981';
      const safeAvatar = isSafeAvatarUrl(preview.previewAvatarUrl)
        ? preview.previewAvatarUrl
        : null;
      if (safeAvatar) {
        const img = document.createElement('img');
        img.src = safeAvatar;
        img.alt = preview.label;
        img.className = 'h-full w-full object-cover';
        img.onerror = () => {
          img.remove();
          chip.style.backgroundColor = safeColor;
          chip.textContent = preview.label.slice(0, 1).toUpperCase();
        };
        chip.appendChild(img);
      } else {
        chip.style.backgroundColor = safeColor;
        chip.textContent = preview.label.slice(0, 1).toUpperCase();
      }
      stack.appendChild(chip);
    } else if (preview.kind === 'place') {
      const safeColor = isSafeHexColor(preview.previewColor) ? preview.previewColor : '#0d9488';
      const chip = document.createElement('span');
      chip.className =
        'relative flex h-5 w-5 items-center justify-center rounded-full border-[1.5px] border-dashed bg-white shadow-sm dark:bg-zinc-900';
      chip.style.borderColor = safeColor;
      const dot = document.createElement('span');
      dot.className = 'h-2 w-2 rounded-full';
      dot.style.backgroundColor = safeColor;
      chip.appendChild(dot);
      stack.appendChild(chip);
    } else {
      const chip = document.createElement('span');
      chip.className =
        'relative flex h-5 w-5 items-center justify-center rounded-md border-[1.5px] border-white bg-zinc-900 text-white shadow-sm dark:border-zinc-800';
      chip.innerHTML =
        '<svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M8 5.14v14l11-7-11-7z"/></svg>';
      stack.appendChild(chip);
    }
  }

  const labelEl = document.createElement('span');
  labelEl.className = 'min-w-0 truncate text-[11px] font-semibold leading-tight';
  labelEl.textContent = cluster.summary.primaryLabel;

  const badgeEl = document.createElement('span');
  badgeEl.className =
    'shrink-0 rounded-full bg-zinc-950 px-1.5 py-0.5 font-mono text-[10px] font-bold leading-none tabular-nums text-white dark:bg-zinc-100 dark:text-zinc-950';
  badgeEl.textContent = `+${cluster.summary.extraCount}`;

  btn.append(stack, labelEl, badgeEl);

  btn.addEventListener('mouseenter', () => {
    root.style.zIndex = '35';
    handlers.onHoverEnter(cluster);
  });
  btn.addEventListener('mouseleave', () => {
    root.style.zIndex = '25';
    handlers.onHoverLeave(cluster);
  });
  btn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    handlers.onClick(cluster);
  });

  root.appendChild(btn);
  return root;
}

/**
 * Builds the expanded spiderfy hub element containing hairline SVG connector spokes
 * radiating from `(0, 0)` and a compact center anchor button to collapse the fan-out.
 */
export function createExpandedSpiderfyHubElement(
  cluster: MapClusterGroup,
  isDark: boolean,
  handlers: SpiderfyHubHandlers,
): HTMLDivElement {
  // Preserve MapLibre `.maplibregl-marker { position: absolute }` on the root element.
  const root = document.createElement('div');
  root.className = 'select-none';
  root.style.width = '0px';
  root.style.height = '0px';
  root.style.zIndex = '34';

  const svgNs = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(svgNs, 'svg');
  svg.setAttribute('width', '1');
  svg.setAttribute('height', '1');
  svg.style.position = 'absolute';
  svg.style.left = '-0.5px';
  svg.style.top = '-0.5px';
  svg.style.overflow = 'visible';
  svg.style.pointerEvents = 'none';
  svg.classList.add('lo-spiderfy-spoke');

  const spokeColor = isDark ? 'rgba(244, 244, 245, 0.5)' : 'rgba(24, 24, 27, 0.42)';
  const haloRing = document.createElementNS(svgNs, 'circle');
  haloRing.setAttribute('cx', '0');
  haloRing.setAttribute('cy', '0');
  haloRing.setAttribute('r', '14');
  haloRing.setAttribute('fill', 'none');
  haloRing.setAttribute('stroke', spokeColor);
  haloRing.setAttribute('stroke-width', '1.25');
  haloRing.setAttribute('stroke-dasharray', '3 3');
  svg.appendChild(haloRing);

  for (const offset of cluster.offsets) {
    const line = document.createElementNS(svgNs, 'line');
    line.setAttribute('x1', '0');
    line.setAttribute('y1', '0');
    line.setAttribute('x2', String(offset.x));
    line.setAttribute('y2', String(offset.y));
    line.setAttribute('stroke', spokeColor);
    line.setAttribute('stroke-width', '1.75');
    line.setAttribute('stroke-linecap', 'round');
    svg.appendChild(line);

    const tip = document.createElementNS(svgNs, 'circle');
    tip.setAttribute('cx', String(offset.x));
    tip.setAttribute('cy', String(offset.y));
    tip.setAttribute('r', '2.5');
    tip.setAttribute('fill', spokeColor);
    svg.appendChild(tip);
  }

  const hubBtn = document.createElement('button');
  hubBtn.type = 'button';
  hubBtn.setAttribute('data-lo-marker', 'cluster-hub');
  hubBtn.setAttribute('aria-label', `Collapse ${cluster.summary.primaryLabel} group`);
  hubBtn.title = `Collapse (${cluster.summary.primaryLabel})`;
  hubBtn.className =
    'flex h-6 w-6 items-center justify-center rounded-full border-2 border-white bg-zinc-950/90 text-white shadow-md backdrop-blur transition-transform duration-150 ease-out hover:scale-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-zinc-900 dark:bg-zinc-100 dark:text-zinc-950';
  hubBtn.style.position = 'absolute';
  hubBtn.style.left = '0px';
  hubBtn.style.top = '0px';
  hubBtn.style.transform = 'translate(-50%, -50%)';
  hubBtn.innerHTML =
    '<svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.75" stroke-linecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12"/></svg>';

  hubBtn.addEventListener('mouseenter', () => handlers.onHubHoverEnter());
  hubBtn.addEventListener('mouseleave', () => handlers.onHubHoverLeave());
  hubBtn.addEventListener('click', (ev) => {
    ev.stopPropagation();
    handlers.onCollapse(cluster);
  });

  root.append(svg, hubBtn);
  return root;
}
