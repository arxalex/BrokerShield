import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BrokerScanResultDto } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

export type ScanStatusFilter = 'all' | 'found' | 'manual_check' | 'private_broker' | 'not_found' | 'error';

const STATUS_LABELS: Record<string, string> = {
  found: 'Listing Found',
  manual_check: 'Manual Check',
  private_broker: 'Direct Request',
  not_found: 'Not Found',
  error: 'Scan Error',
};

const LINK_LABELS: Record<string, string> = {
  found: 'Inspect listing',
  not_found: 'Inspect listing',
  manual_check: 'Open search page',
  private_broker: 'Opt-out portal',
  error: 'Open page',
};

@Component({
  selector: 'app-scans-page',
  standalone: true,
  imports: [CommonModule],
  templateUrl: './scans.component.html',
  styleUrl: './scans.component.css',
})
export class ScansComponent {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly statusFilter = signal<ScanStatusFilter>('all');

  readonly latestScan = computed(() => this.state.scans()[0] ?? null);

  readonly filteredResults = computed<BrokerScanResultDto[]>(() => {
    const scan = this.latestScan();
    if (!scan) return [];
    const filter = this.statusFilter();
    if (filter === 'all') return scan.results;
    return scan.results.filter((r) => r.status === filter);
  });

  statusLabel(status: string): string {
    return STATUS_LABELS[status] || status.replace(/_/g, ' ');
  }

  statusHelp(status: string): string {
    switch (status) {
      case 'found':
        return 'Your details appeared in a public directory search.';
      case 'manual_check':
        return 'Site blocked automated checks (e.g., HTTP 403/CAPTCHA). Open link manually to verify.';
      case 'private_broker':
        return 'No public lookup directory exists (B2B / identity graph). Queue a direct deletion email.';
      case 'not_found':
        return 'Public search returned no matching listing.';
      case 'error':
        return 'Network or timeout error while checking this broker.';
      default:
        return '';
    }
  }

  linkLabel(status: string): string {
    return LINK_LABELS[status] || 'Open link';
  }

  runScan(): void {
    const user = this.state.currentUser();
    if (!user) return;
    this.state.scanning.set(true);
    this.state.flashInfo(`Scanning ${this.state.brokers().length} data brokers for ${user.fullName}...`, 'Scan Started');
    this.api.runLiveScan(user.id).subscribe({
      next: (res) => {
        this.state.scanning.set(false);
        this.state.scanPromptMember.set(null);
        const s = res.scan;
        if (s.foundCount > 0) {
          this.state.flashWarning(
            `Found ${s.foundCount} public listing(s), ${s.manualCheckCount} manual check(s), and ${s.privateBrokerCount} direct-request broker(s).`,
            'Scan Complete',
          );
        } else {
          this.state.flashOk(
            `Checked ${s.totalChecked} brokers: no public matches found (${s.manualCheckCount} manual, ${s.privateBrokerCount} direct request).`,
            'Scan Complete',
          );
        }
        this.state.reload();
      },
      error: (err) => {
        this.state.scanning.set(false);
        this.state.flashError(err, 'Broker scan failed.');
      },
    });
  }

  queueBroker(memberId: string, brokerId: string): void {
    this.api.queueBrokers(memberId, [brokerId]).subscribe({
      next: () => {
        this.state.flashOk('Broker queued for statutory deletion request.');
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Failed to queue broker.'),
    });
  }

  queueAllFound(): void {
    const scan = this.latestScan();
    if (!scan) return;
    const foundIds = scan.results.filter((r) => r.status === 'found').map((r) => r.brokerId);
    if (!foundIds.length) return;
    this.api.queueBrokers(scan.memberId, foundIds).subscribe({
      next: (r) => {
        this.state.flashOk(`Queued ${r.addedCount} broker(s) for statutory removal.`);
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Failed to queue brokers.'),
    });
  }
}
