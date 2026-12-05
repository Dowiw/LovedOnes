'use client';

export interface SystemNotificationOptions {
  title: string;
  body?: string;
  tag?: string;
  silent?: boolean;
  url?: string;
  groupId?: string;
  tab?: string;
  onClick?: () => void;
}

/**
 * Displays a foreground OS notification using `ServiceWorkerRegistration.showNotification()`
 * first (required on Android Chrome where `new Notification()` throws Illegal constructor),
 * falling back to `new Notification()` only when no Service Worker registration is active.
 */
export async function showSystemNotification(
  options: SystemNotificationOptions,
): Promise<boolean> {
  if (typeof window === 'undefined' || typeof Notification === 'undefined') {
    return false;
  }
  if (Notification.permission !== 'granted') {
    return false;
  }

  const notificationOpts: NotificationOptions & { renotify?: boolean } = {
    body: options.body,
    tag: options.tag ?? 'lovedones-alert',
    icon: '/icons/icon-192.png',
    badge: '/icons/icon-192.png',
    silent: options.silent,
    renotify: Boolean(options.tag),
    data: {
      url: options.url ?? '/',
      groupId: options.groupId,
      tab: options.tab,
    },
  };

  if ('serviceWorker' in navigator) {
    try {
      const ready = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => window.setTimeout(() => resolve(null), 900)),
      ]);
      if (ready && typeof ready.showNotification === 'function') {
        await ready.showNotification(options.title, notificationOpts);
        return true;
      }
    } catch {
      // Fall through to standard Notification constructor
    }
  }

  try {
    const note = new Notification(options.title, {
      body: options.body,
      tag: options.tag ?? 'lovedones-alert',
      icon: '/icons/icon-192.png',
      silent: options.silent,
    });
    if (options.onClick) {
      note.onclick = () => {
        window.focus();
        options.onClick?.();
        note.close();
      };
    }
    return true;
  } catch {
    return false;
  }
}
