import { Injectable, computed, inject, signal } from '@angular/core';
import { firstValueFrom } from 'rxjs';
import {
  BreachStateDto,
  BrokerScanRunDto,
  DataBrokerDto,
  EmailSettingsDto,
  FamilyMemberDto,
  RemovalRequestDto,
} from '../models/api.models';
import { ApiService } from './api.service';
import { NotificationService } from './notification.service';

@Injectable({ providedIn: 'root' })
export class AppStateService {
  private readonly api = inject(ApiService);
  private readonly notify = inject(NotificationService);
  private initPromise: Promise<void> | null = null;

  readonly authChecked = signal(false);
  readonly hasAccounts = signal(true);
  readonly currentUser = signal<FamilyMemberDto | null>(null);
  readonly scanPromptMember = signal<FamilyMemberDto | null>(null);

  readonly members = signal<FamilyMemberDto[]>([]);
  readonly brokers = signal<DataBrokerDto[]>([]);
  readonly githubSyncUrl = signal('');
  readonly requests = signal<RemovalRequestDto[]>([]);
  readonly scans = signal<BrokerScanRunDto[]>([]);
  readonly breachState = signal<BreachStateDto | null>(null);
  readonly emailSettings = signal<EmailSettingsDto | null>(null);

  readonly scanning = signal(false);
  readonly checkingReplies = signal(false);
  readonly statusOk = signal('');
  readonly statusError = signal('');

  readonly userInitials = computed(() => {
    const name = this.currentUser()?.fullName || 'U';
    return name
      .split(/\s+/)
      .slice(0, 2)
      .map((part) => part[0]?.toUpperCase() || '')
      .join('');
  });

  readonly removedCount = computed(() => this.requests().filter((r) => r.status === 'confirmed_removed').length);
  readonly queuedCount = computed(() => this.requests().filter((r) => r.status === 'queued').length);
  readonly openBreachCount = computed(() => {
    const state = this.breachState();
    if (!state) return 0;
    let total = 0;
    for (const scan of state.scans) {
      const key = (scan.query || scan.email).toLowerCase();
      const resolvedSet = new Set(state.resolvedBreaches[key] ?? []);
      total += scan.breaches.filter((b) => !resolvedSet.has(b.name)).length;
    }
    return total;
  });

  ensureInitialized(): Promise<void> {
    if (!this.initPromise) {
      this.initPromise = this.checkSession();
    }
    return this.initPromise;
  }

  async checkSession(): Promise<void> {
    try {
      const status = await firstValueFrom(this.api.getAuthStatus());
      this.hasAccounts.set(status.hasAccounts);
      if (status.user) {
        this.currentUser.set(status.user);
        this.reload();
      } else if (status.hasAccounts && status.hasRefreshCookie) {
        // Try silent refresh via HttpOnly refresh cookie if access token was missing or expired.
        try {
          const refreshed = await firstValueFrom(this.api.refreshAccessToken());
          this.currentUser.set(refreshed.user);
          this.reload();
        } catch {
          this.api.setToken(null);
          this.currentUser.set(null);
        }
      } else {
        this.api.setToken(null);
        this.currentUser.set(null);
      }
    } catch {
      this.flashError(null, 'Unable to reach backend API.');
    } finally {
      this.authChecked.set(true);
    }
  }

  setSession(token: string, user: FamilyMemberDto, promptInitialScan = false): void {
    this.api.setToken(token);
    this.hasAccounts.set(true);
    this.currentUser.set(user);
    this.scanPromptMember.set(promptInitialScan ? user : null);
    this.statusError.set('');
    this.statusOk.set('');
    this.reload();
  }

  clearSession(): void {
    this.api.setToken(null);
    this.currentUser.set(null);
    this.scanPromptMember.set(null);
    this.members.set([]);
    this.requests.set([]);
    this.scans.set([]);
    this.breachState.set(null);
    this.emailSettings.set(null);
  }

  reload(): void {
    if (!this.currentUser()) return;
    this.api.getMembers().subscribe({ next: (m) => this.members.set(m), error: () => {} });
    this.api.getRequests().subscribe({ next: (r) => this.requests.set(r), error: () => {} });
    this.api.getScans().subscribe({ next: (s) => this.scans.set(s.scans), error: () => {} });
    this.api.getBreaches().subscribe({ next: (b) => this.breachState.set(b), error: () => {} });
    this.api.getBrokers().subscribe({
      next: (b) => {
        this.brokers.set(b.brokers);
        this.githubSyncUrl.set(b.brokerSync.githubJsonUrl);
      },
      error: () => {},
    });
    if (this.currentUser()?.role === 'admin') {
      this.api.getEmailSettings().subscribe({ next: (s) => this.emailSettings.set(s), error: () => {} });
    }
  }

  brokerName(id: string): string {
    return this.brokers().find((b) => b.id === id)?.name || id;
  }

  flashOk(msg: string, title?: string): void {
    this.statusError.set('');
    this.statusOk.set(msg);
    this.notify.success(msg, title);
  }

  flashInfo(msg: string, title?: string): void {
    this.notify.info(msg, title);
  }

  flashWarning(msg: string, title?: string): void {
    this.notify.warning(msg, title);
  }

  flashError(err: { error?: { detail?: string } } | null | undefined, fallback: string, title?: string): void {
    const msg = err?.error?.detail || fallback;
    this.statusOk.set('');
    this.statusError.set(msg);
    this.notify.error(msg, title);
  }

  clearNotices(): void {
    this.statusOk.set('');
    this.statusError.set('');
  }
}
