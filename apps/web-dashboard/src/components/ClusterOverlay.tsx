'use client';

import { useEffect, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import { ArrowLeft, ChevronDown, ChevronUp, MapPin, Play, X } from 'lucide-react';
import {
  isSafeAvatarUrl,
  isSafeHexColor,
  type ClusterableMapItem,
  type MapClusterGroup,
  type MapClusterItemKind,
  type ScreenPoint,
} from '@loved-ones/shared';
import {
  computeAnchoredPopoverPosition,
  formatClusterSectionSummary,
  groupClusterItemsBySection,
  selectBalancedClusterPreview,
  type CameraBreadcrumb,
  type ClusterItemDisplayMeta,
} from '@/lib/mapClusterDom';

interface ClusterOverlayProps {
  openCluster: MapClusterGroup | null;
  openClusterHeading?: string | null;
  anchorPoint: ScreenPoint | null;
  pillHalfWidth?: number;
  containerSize: { width: number; height: number };
  itemMetaMap: ReadonlyMap<string, ClusterItemDisplayMeta>;
  cameraHistory: readonly CameraBreadcrumb[];
  onBackCamera: () => void;
  onDismissBackBreadcrumb?: () => void;
  onSelectItem: (item: ClusterableMapItem) => void;
  onCloseCluster: () => void;
  popoverRef?: RefObject<HTMLDivElement | null>;
  onPopoverLayout?: (size: { width: number; height: number }) => void;
}

function ItemThumb({
  item,
  meta,
  size = 'sm',
}: {
  item: ClusterableMapItem;
  meta?: ClusterItemDisplayMeta;
  size?: 'sm' | 'md';
}) {
  const dim = size === 'sm' ? 'h-7 w-7' : 'h-8 w-8';
  if (item.kind === 'place') {
    const color = isSafeHexColor(meta?.accentColor ?? item.previewColor)
      ? (meta?.accentColor ?? item.previewColor)!
      : '#0d9488';
    return (
      <span
        className={`flex shrink-0 ${dim} items-center justify-center rounded-full border border-dashed bg-white shadow-sm dark:bg-zinc-900`}
        style={{ borderColor: color, color }}
      >
        <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
      </span>
    );
  }
  if (item.kind === 'video') {
    return (
      <span
        className={`flex shrink-0 ${dim} items-center justify-center rounded-lg border border-zinc-200/80 bg-zinc-900 text-white shadow-sm dark:border-zinc-700/80 ${
          meta?.isFuzzed ? 'ring-1 ring-amber-400/70' : ''
        }`}
      >
        <Play className="h-3 w-3 translate-x-[0.5px] fill-current" aria-hidden="true" />
      </span>
    );
  }
  const color = isSafeHexColor(meta?.accentColor ?? item.previewColor)
    ? (meta?.accentColor ?? item.previewColor)!
    : '#10b981';
  const avatar = isSafeAvatarUrl(meta?.avatarUrl ?? item.previewAvatarUrl)
    ? (meta?.avatarUrl ?? item.previewAvatarUrl)!
    : null;
  if (avatar) {
    return (
      <span
        className={`flex shrink-0 ${dim} items-center justify-center overflow-hidden rounded-full border-2 bg-zinc-900`}
        style={{ borderColor: color }}
      >
        <img src={avatar} alt={item.label} className="h-full w-full object-cover" />
      </span>
    );
  }
  return (
    <span
      className={`flex shrink-0 ${dim} items-center justify-center rounded-full border-2 bg-zinc-100 text-[11px] font-bold text-zinc-900 dark:bg-zinc-800 dark:text-zinc-50`}
      style={{ borderColor: color }}
    >
      {item.label.slice(0, 1).toUpperCase()}
    </span>
  );
}

/**
 * Renders the persistent click-to-toggle cluster experience:
 * - Desktop (`>= 640px`): anchored Popover grouped into `People`, `Moments`, and `Places`.
 * - Phone (`< 640px`): thumb-friendly horizontal snap Card Strip above the bottom dock.
 * - Floating `← Back` camera breadcrumb after drilling into a spread-out cluster.
 */
export function ClusterOverlay({
  openCluster,
  openClusterHeading,
  anchorPoint,
  pillHalfWidth = 88,
  containerSize,
  itemMetaMap,
  cameraHistory,
  onBackCamera,
  onDismissBackBreadcrumb,
  onSelectItem,
  onCloseCluster,
  popoverRef,
  onPopoverLayout,
}: ClusterOverlayProps) {
  const [overflowOpen, setOverflowOpen] = useState(false);
  const [collapsedSections, setCollapsedSections] = useState<Set<MapClusterItemKind>>(
    () => new Set(),
  );
  const [isBackHovered, setIsBackHovered] = useState(false);
  const internalPopoverRef = useRef<HTMLDivElement | null>(null);
  const activePopoverRef = popoverRef ?? internalPopoverRef;

  useEffect(() => {
    setOverflowOpen(false);
    setCollapsedSections(new Set());
  }, [openCluster?.clusterId]);

  const toggleSection = (kind: MapClusterItemKind) => {
    setCollapsedSections((prev) => {
      const next = new Set(prev);
      if (next.has(kind)) {
        next.delete(kind);
      } else {
        next.add(kind);
      }
      return next;
    });
  };

  const topBreadcrumb =
    cameraHistory.length > 0 ? cameraHistory[cameraHistory.length - 1] : null;
  const topBreadcrumbKey = topBreadcrumb
    ? `${topBreadcrumb.label}:${topBreadcrumb.zoom}:${topBreadcrumb.center[0]}:${topBreadcrumb.center[1]}`
    : null;

  useEffect(() => {
    if (!topBreadcrumbKey) {
      setIsBackHovered(false);
    }
  }, [topBreadcrumbKey]);

  // Auto-dismiss the floating "Back to <label>" breadcrumb if ignored for 5 seconds.
  useEffect(() => {
    if (!topBreadcrumbKey || !onDismissBackBreadcrumb || isBackHovered) return;
    const timer = window.setTimeout(() => {
      onDismissBackBreadcrumb();
    }, 5000);
    return () => window.clearTimeout(timer);
  }, [topBreadcrumbKey, isBackHovered, onDismissBackBreadcrumb]);

  const isPhone = containerSize.width > 0 && containerSize.width < 640;
  const groups = openCluster ? groupClusterItemsBySection(openCluster.items) : [];
  const orderedItems = groups.flatMap((g) => g.items);
  const summaryText = openCluster ? formatClusterSectionSummary(groups) : '';
  const hasPlaceAnchor =
    openCluster && openCluster.summary.counts.place === 1
      ? openCluster.items.find((i) => i.kind === 'place')?.label
      : null;
  const headingText =
    openClusterHeading?.trim() ||
    (hasPlaceAnchor ? `At ${hasPlaceAnchor}` : openCluster?.summary.primaryLabel ?? '');

  const preview = selectBalancedClusterPreview(groups);
  const estimatedPopoverHeight = Math.min(
    360,
    46 +
      groups.reduce((acc, g) => {
        const count = preview.pickedByKind.get(g.kind)?.length ?? 0;
        if (count === 0) return acc;
        return collapsedSections.has(g.kind) ? acc + 24 : acc + 24 + count * 42;
      }, 0) +
      (preview.hiddenCount > 0 ? 38 : 0),
  );
  const popoverWidth = 272;
  const popoverPos =
    openCluster && anchorPoint && containerSize.width > 0 && containerSize.height > 0
      ? computeAnchoredPopoverPosition(
          anchorPoint,
          containerSize,
          { width: popoverWidth, height: estimatedPopoverHeight },
          {
            pillGapX: Math.max(44, Math.round(pillHalfWidth) + 12),
            edgeMargin: 16,
            topSafeMargin: 16,
            bottomSafeMargin: 82,
            round: false,
          },
        )
      : null;

  useLayoutEffect(() => {
    if (!openCluster || isPhone || overflowOpen) return;
    const el = activePopoverRef.current;
    if (!el || !onPopoverLayout) return;
    const width = el.offsetWidth || popoverWidth;
    const height = el.offsetHeight || estimatedPopoverHeight;
    onPopoverLayout({ width, height });
  }, [
    openCluster?.clusterId,
    isPhone,
    overflowOpen,
    orderedItems.length,
    estimatedPopoverHeight,
    collapsedSections,
    activePopoverRef,
    onPopoverLayout,
  ]);

  const stripCards = orderedItems.length > 4 ? orderedItems.slice(0, 4) : orderedItems;
  const showFloatingBack = Boolean(topBreadcrumb) && !(isPhone && openCluster);

  return (
    <div className="pointer-events-none absolute inset-0 z-40">
      {/* Standalone floating ← Back camera breadcrumb (desktop, or phone when strip is closed) */}
      {showFloatingBack && topBreadcrumb ? (
        <div className="pointer-events-auto absolute bottom-[calc(4.5rem+var(--lo-safe-bottom,0px))] left-1/2 -translate-x-1/2 sm:bottom-[calc(4.75rem+var(--lo-safe-bottom,0px))]">
          <button
            type="button"
            onPointerEnter={() => setIsBackHovered(true)}
            onPointerLeave={() => setIsBackHovered(false)}
            onFocus={() => setIsBackHovered(true)}
            onBlur={() => setIsBackHovered(false)}
            onClick={(e) => {
              e.stopPropagation();
              onBackCamera();
            }}
            className="lo-cluster-pill-in flex items-center gap-1.5 rounded-full border border-zinc-200/95 bg-white/95 px-3 py-1.5 text-xs font-semibold text-zinc-950 shadow-[0_10px_26px_rgba(9,9,11,0.2)] backdrop-blur-xl transition-transform hover:scale-105 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-50"
            aria-label={`Zoom back out to ${topBreadcrumb.label}`}
          >
            <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
            <span>Back to {topBreadcrumb.label}</span>
          </button>
        </div>
      ) : null}

      {/* Desktop Anchored Popover (grouped into People / Moments / Places) */}
      {openCluster && !isPhone && !overflowOpen && popoverPos ? (
        <div
          ref={activePopoverRef}
          data-lo-cluster-popover="1"
          onClick={(e) => e.stopPropagation()}
          style={{
            left: 0,
            top: 0,
            width: `${popoverWidth}px`,
            transform: `translate3d(${popoverPos.left}px, ${popoverPos.top}px, 0)`,
            willChange: 'transform',
          }}
          className="pointer-events-auto absolute"
        >
          <div className="lo-feedback-in rounded-2xl border border-zinc-200/95 bg-white/95 p-2.5 shadow-[0_18px_46px_rgba(9,9,11,0.26)] backdrop-blur-xl dark:border-zinc-700/90 dark:bg-zinc-900/95">
          <div className="mb-2 flex items-center justify-between gap-2 border-b border-zinc-200/80 px-1 pb-2 dark:border-zinc-800">
            <p className="min-w-0 truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              {headingText}
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseCluster();
              }}
              aria-label="Close group popover"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-rose-500 transition-colors hover:bg-rose-50 hover:text-rose-600 dark:text-rose-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="space-y-2">
            {groups.map((group) => {
              const shown = preview.pickedByKind.get(group.kind) ?? [];
              if (shown.length === 0) return null;
              const isPartial = shown.length < group.items.length;
              const isCollapsed = collapsedSections.has(group.kind);
              return (
                <div key={group.kind} className="space-y-0.5">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${group.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSection(group.kind);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-1.5 py-0.5 text-left transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70"
                  >
                    <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {group.title}
                    </span>
                    <span className="flex items-center gap-1 font-mono text-[10px] tabular-nums text-zinc-400 dark:text-zinc-500">
                      <span>
                        {isPartial ? `${shown.length}/${group.items.length}` : group.items.length}
                      </span>
                      {isCollapsed ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                  {!isCollapsed &&
                    shown.map((item) => {
                      const meta = itemMetaMap.get(item.key);
                      return (
                        <button
                          key={item.key}
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onSelectItem(item);
                          }}
                          className="flex w-full items-center gap-2 rounded-xl px-1.5 py-1.5 text-left transition-colors hover:bg-zinc-100/90 dark:hover:bg-zinc-800/90"
                        >
                          <ItemThumb item={item} meta={meta} size="sm" />
                          <span className="min-w-0 flex-1">
                            <span className="block truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                              {item.label}
                            </span>
                            <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                              {meta?.subtitle ?? ''}
                            </span>
                          </span>
                          {meta?.badge ? (
                            <span className="shrink-0 rounded-md border border-zinc-200/90 bg-zinc-50 px-1.5 py-0.5 font-mono text-[10px] font-medium tabular-nums text-zinc-600 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                              {meta.badge}
                            </span>
                          ) : null}
                        </button>
                      );
                    })}
                </div>
              );
            })}
          </div>

          {preview.hiddenCount > 0 ? (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOverflowOpen(true);
              }}
              className="mt-2 w-full rounded-xl border border-zinc-200 bg-zinc-50 py-1.5 text-xs font-semibold text-zinc-900 transition-colors hover:border-zinc-400 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800/90 dark:text-zinc-100 dark:hover:border-zinc-500"
            >
              View all ({orderedItems.length})
            </button>
          ) : null}
          </div>
        </div>
      ) : null}

      {/* Phone Horizontal Snap-Scrolling Card Strip above bottom dock */}
      {openCluster && isPhone && !overflowOpen ? (
        <div
          data-lo-cluster-strip="1"
          onClick={(e) => e.stopPropagation()}
          className="lo-feedback-in pointer-events-auto absolute inset-x-3 bottom-[calc(4.5rem+var(--lo-safe-bottom,0px))] flex flex-col gap-1.5"
        >
          <div className="flex items-center justify-between gap-2 px-0.5">
            <div className="flex min-w-0 items-center gap-1.5">
              {topBreadcrumb ? (
                <button
                  type="button"
                  onPointerEnter={() => setIsBackHovered(true)}
                  onPointerLeave={() => setIsBackHovered(false)}
                  onFocus={() => setIsBackHovered(true)}
                  onBlur={() => setIsBackHovered(false)}
                  onClick={(e) => {
                    e.stopPropagation();
                    onBackCamera();
                  }}
                  aria-label={`Zoom back out to ${topBreadcrumb.label}`}
                  className="flex shrink-0 items-center gap-1 rounded-full border border-zinc-200/95 bg-white/95 px-2.5 py-1 text-xs font-semibold text-zinc-950 shadow-md backdrop-blur-xl dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-50"
                >
                  <ArrowLeft className="h-3 w-3" aria-hidden="true" />
                  <span>{topBreadcrumb.label}</span>
                </button>
              ) : null}
              <span className="truncate rounded-full border border-zinc-200/95 bg-white/95 px-2.5 py-1 text-xs font-semibold text-zinc-950 shadow-md backdrop-blur-xl dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-zinc-50">
                {summaryText}
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onCloseCluster();
              }}
              aria-label="Close card strip"
              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-zinc-200/95 bg-white/95 text-rose-500 shadow-md backdrop-blur-xl transition-colors hover:bg-rose-50 hover:text-rose-600 dark:border-zinc-700/90 dark:bg-zinc-900/95 dark:text-rose-400 dark:hover:bg-rose-950/60 dark:hover:text-rose-300"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div className="flex snap-x snap-mandatory items-stretch gap-2 overflow-x-auto pb-0.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
            {stripCards.map((item) => {
              const meta = itemMetaMap.get(item.key);
              const kindSub =
                item.kind === 'video'
                  ? `Moment · ${meta?.badge ?? ''}`
                  : item.kind === 'place'
                    ? `Place · ${meta?.badge ?? ''}`
                    : meta?.badge || meta?.subtitle || '';
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectItem(item);
                  }}
                  className="flex w-[144px] shrink-0 snap-start items-center gap-2 rounded-2xl border border-zinc-200/95 bg-white/95 p-2.5 text-left shadow-[0_12px_28px_rgba(9,9,11,0.22)] backdrop-blur-xl transition-transform active:scale-[0.98] dark:border-zinc-700/90 dark:bg-zinc-900/95"
                >
                  <ItemThumb item={item} meta={meta} size="sm" />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                      {item.label}
                    </span>
                    <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                      {kindSub}
                    </span>
                  </span>
                </button>
              );
            })}
            {orderedItems.length > stripCards.length ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setOverflowOpen(true);
                }}
                className="flex w-[118px] shrink-0 snap-start items-center justify-center rounded-2xl border border-dashed border-zinc-400 bg-white/95 p-2.5 text-xs font-semibold text-zinc-950 shadow-[0_12px_28px_rgba(9,9,11,0.18)] backdrop-blur-xl dark:border-zinc-500 dark:bg-zinc-900/95 dark:text-zinc-50"
              >
                View all ({orderedItems.length})
              </button>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Grouped Overflow Card ("View all (N)") for crowded spots on both Phone & Desktop */}
      {openCluster && overflowOpen ? (
        <div
          data-lo-cluster-overflow="1"
          onClick={(e) => e.stopPropagation()}
          className="lo-feedback-in pointer-events-auto absolute inset-x-3 bottom-[calc(4.5rem+var(--lo-safe-bottom,0px))] max-h-[60vh] overflow-y-auto rounded-2xl border border-zinc-200/95 bg-white/95 p-3 shadow-[0_20px_54px_rgba(9,9,11,0.3)] backdrop-blur-xl sm:inset-x-auto sm:bottom-[calc(4.75rem+var(--lo-safe-bottom,0px))] sm:left-1/2 sm:w-[400px] sm:-translate-x-1/2 dark:border-zinc-700/90 dark:bg-zinc-900/95"
        >
          <div className="mb-2.5 flex items-center justify-between gap-2 border-b border-zinc-200/80 pb-2 dark:border-zinc-800">
            <p className="min-w-0 truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
              {headingText}
            </p>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setOverflowOpen(false);
              }}
              className="shrink-0 rounded-lg border border-zinc-200 bg-zinc-50 px-2.5 py-1 text-xs font-semibold text-zinc-900 hover:bg-zinc-100 dark:border-zinc-700 dark:bg-zinc-800 dark:text-zinc-100 dark:hover:bg-zinc-700"
            >
              Done
            </button>
          </div>
          <div className="space-y-2.5">
            {groups.map((group) => {
              const isCollapsed = collapsedSections.has(group.kind);
              return (
                <div key={group.kind} className="space-y-1">
                  <button
                    type="button"
                    aria-expanded={!isCollapsed}
                    aria-label={`${isCollapsed ? 'Expand' : 'Collapse'} ${group.title}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      toggleSection(group.kind);
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-0.5 py-0.5 text-left transition-colors hover:bg-zinc-100/80 dark:hover:bg-zinc-800/70"
                  >
                    <span className="text-[11px] font-semibold text-zinc-500 dark:text-zinc-400">
                      {group.title}
                    </span>
                    <span className="flex items-center gap-1 font-mono text-[10px] tabular-nums text-zinc-400 dark:text-zinc-500">
                      <span>{group.items.length}</span>
                      {isCollapsed ? (
                        <ChevronDown className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <ChevronUp className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </span>
                  </button>
                  {!isCollapsed && (
                    <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {group.items.map((item) => {
                        const meta = itemMetaMap.get(item.key);
                        return (
                          <button
                            key={item.key}
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setOverflowOpen(false);
                              onSelectItem(item);
                            }}
                            className="flex min-w-0 items-center gap-2 rounded-xl border border-zinc-200/80 bg-zinc-50/90 px-2 py-1.5 text-left transition-colors hover:border-zinc-400 hover:bg-zinc-100 dark:border-zinc-800 dark:bg-zinc-800/70 dark:hover:border-zinc-600 dark:hover:bg-zinc-800"
                          >
                            <ItemThumb item={item} meta={meta} size="sm" />
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-semibold text-zinc-950 dark:text-zinc-50">
                                {item.label}
                              </span>
                              <span className="block truncate text-[11px] text-zinc-500 dark:text-zinc-400">
                                {meta?.badge || meta?.subtitle || ''}
                              </span>
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
    </div>
  );
}
