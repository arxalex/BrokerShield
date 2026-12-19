import { Injectable, signal } from '@angular/core';

export type ToastLevel = 'success' | 'info' | 'warning' | 'error';

export interface ToastNotification {
  id: number;
  level: ToastLevel;
  title: string;
  message: string;
  durationMs: number;
}

const DEFAULT_DURATIONS: Record<ToastLevel, number> = {
  success: 4000,
  info: 4500,
  warning: 6000,
  error: 7500,
};

const MAX_VISIBLE_TOASTS = 4;

@Injectable({ providedIn: 'root' })
export class NotificationService {
  private nextId = 1;
  private readonly timers = new Map<number, ReturnType<typeof setTimeout>>();

  readonly toasts = signal<ToastNotification[]>([]);

  show(level: ToastLevel, message: string, title?: string, durationMs?: number): number {
    const cleanMessage = message.trim();
    if (!cleanMessage) return -1;

    // Deduplicate identical active notifications to avoid spam bursts.
    const existing = this.toasts().find((t) => t.level === level && t.message === cleanMessage);
    if (existing) {
      this.restartTimer(existing.id, existing.durationMs);
      return existing.id;
    }

    const id = this.nextId++;
    const toast: ToastNotification = {
      id,
      level,
      title: (title || '').trim(),
      message: cleanMessage,
      durationMs: durationMs ?? DEFAULT_DURATIONS[level],
    };

    const current = this.toasts();
    const next = [...current, toast];
    while (next.length > MAX_VISIBLE_TOASTS) {
      const dropped = next.shift();
      if (dropped) this.clearTimer(dropped.id);
    }
    this.toasts.set(next);

    if (toast.durationMs > 0) {
      this.restartTimer(id, toast.durationMs);
    }
    return id;
  }

  success(message: string, title?: string): number {
    return this.show('success', message, title);
  }

  info(message: string, title?: string): number {
    return this.show('info', message, title);
  }

  warning(message: string, title?: string): number {
    return this.show('warning', message, title);
  }

  error(message: string, title?: string): number {
    return this.show('error', message, title);
  }

  pause(id: number): void {
    this.clearTimer(id);
  }

  resume(id: number): void {
    const toast = this.toasts().find((t) => t.id === id);
    if (toast && toast.durationMs > 0) {
      this.restartTimer(id, Math.min(toast.durationMs, 3500));
    }
  }

  dismiss(id: number): void {
    this.clearTimer(id);
    this.toasts.update((list) => list.filter((t) => t.id !== id));
  }

  clear(): void {
    for (const id of this.timers.keys()) {
      this.clearTimer(id);
    }
    this.toasts.set([]);
  }

  private restartTimer(id: number, delayMs: number): void {
    this.clearTimer(id);
    const handle = setTimeout(() => {
      this.timers.delete(id);
      this.toasts.update((list) => list.filter((t) => t.id !== id));
    }, delayMs);
    this.timers.set(id, handle);
  }

  private clearTimer(id: number): void {
    const existing = this.timers.get(id);
    if (existing !== undefined) {
      clearTimeout(existing);
      this.timers.delete(id);
    }
  }
}
