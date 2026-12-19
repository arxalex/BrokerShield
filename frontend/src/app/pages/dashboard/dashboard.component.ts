import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { escapeCsvCell } from '../../lib/local-scanner';
import { RemovalRequestDto, RequestMessagePreviewDto } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-dashboard-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './dashboard.component.html',
  styleUrl: './dashboard.component.css',
})
export class DashboardComponent {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  readonly state = inject(AppStateService);

  readonly selectedRequestId = signal<string | null>(null);
  readonly selectedRequest = computed<RemovalRequestDto | null>(() => {
    const id = this.selectedRequestId();
    if (!id) return null;
    return this.state.requests().find((r) => r.id === id) ?? null;
  });

  readonly messagePreview = signal<RequestMessagePreviewDto | null>(null);
  readonly loadingPreview = signal(false);

  replyTextToClassify = '';
  applyReplyClassification = true;
  rebuttalBody = '';
  readonly classifiedReplySummary = signal<{ label: string; plainExplanation: string } | null>(null);

  openDetails(req: RemovalRequestDto): void {
    this.selectedRequestId.set(req.id);
    this.classifiedReplySummary.set(null);
    this.replyTextToClassify = '';
    this.rebuttalBody = '';
    this.messagePreview.set(null);
    this.loadingPreview.set(true);
    this.api.getRequestPreview(req.id).subscribe({
      next: (preview) => {
        if (this.selectedRequestId() === req.id) {
          this.messagePreview.set(preview);
          this.loadingPreview.set(false);
        }
      },
      error: (err) => {
        if (this.selectedRequestId() === req.id) {
          this.loadingPreview.set(false);
          this.state.flashError(err, 'Could not load message preview.');
        }
      },
    });
  }

  closeDetails(): void {
    this.selectedRequestId.set(null);
    this.messagePreview.set(null);
    this.loadingPreview.set(false);
  }

  async copyPreview(): Promise<void> {
    const p = this.messagePreview();
    if (!p) return;
    try {
      await navigator.clipboard.writeText(`Subject: ${p.subject}\n\n${p.body}`);
      this.state.flashOk('Message copied to clipboard.');
    } catch {
      this.state.flashWarning('Clipboard access blocked. Select and copy the preview text manually.');
    }
  }

  formatStatus(status: string): string {
    return status
      .split('_')
      .map((part) => (part ? part[0]!.toUpperCase() + part.slice(1) : ''))
      .join(' ');
  }

  runScan(): void {
    const user = this.state.currentUser();
    if (!user) return;
    this.state.scanning.set(true);
    this.state.flashInfo(`Scanning ${this.state.brokers().length} data brokers...`, 'Scan Started');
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
          this.state.flashOk(`Checked ${s.totalChecked} brokers with no public matches found.`, 'Scan Complete');
        }
        this.state.reload();
        this.router.navigateByUrl('/scans');
      },
      error: (err) => {
        this.state.scanning.set(false);
        this.state.flashError(err, 'Broker scan failed.');
      },
    });
  }

  checkReplies(): void {
    this.state.checkingReplies.set(true);
    this.api.checkReplies().subscribe({
      next: (r) => {
        this.state.checkingReplies.set(false);
        if (r.matchedCount > 0) {
          this.state.flashOk(`Checked ${r.checkedMessages} message(s); matched ${r.matchedCount} reply(s).`);
        } else {
          this.state.flashInfo(`Checked ${r.checkedMessages} message(s); no new broker replies matched.`);
        }
        this.state.reload();
      },
      error: (err) => {
        this.state.checkingReplies.set(false);
        this.state.flashError(err, 'IMAP check failed.');
      },
    });
  }

  sendAllQueued(): void {
    this.api.sendQueued().subscribe({
      next: (r) => {
        if (r.failedCount > 0) {
          this.state.flashWarning(
            `Sent ${r.sentCount} request(s), but ${r.failedCount} failed.${r.lastError ? ' ' + r.lastError : ''}`,
          );
        } else {
          this.state.flashOk(`Sent ${r.sentCount} request(s).`);
        }
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Failed to send queued emails.'),
    });
  }

  sendNow(id: string): void {
    this.api.sendRequest(id).subscribe({
      next: () => {
        this.state.flashOk('Deletion request sent.');
        this.state.reload();
      },
      error: (err) => {
        this.state.flashError(err, 'Email not sent.');
        this.state.reload();
      },
    });
  }

  markRemoved(id: string): void {
    this.api.markRemoved(id).subscribe({
      next: () => {
        this.state.flashOk('Marked as confirmed removed.');
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Failed to update status.'),
    });
  }

  chaseQuiet(): void {
    this.api.chaseQuiet().subscribe({
      next: (r) => {
        if (r.chasedCount > 0) {
          this.state.flashOk(`Sent ${r.chasedCount} follow-up notice(s).`);
        } else {
          this.state.flashInfo('No overdue requests need a follow-up right now.');
        }
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Follow-up send failed.'),
    });
  }

  classifyReply(): void {
    const req = this.selectedRequest();
    if (!req || this.replyTextToClassify.trim().length < 5) return;
    this.api.classifyReply(req.id, this.replyTextToClassify.trim(), this.applyReplyClassification).subscribe({
      next: (res) => {
        this.classifiedReplySummary.set({ label: res.label, plainExplanation: res.plainExplanation });
        this.rebuttalBody = res.rebuttalBody;
        this.replyTextToClassify = '';
        if (this.applyReplyClassification) {
          this.state.reload();
        }
      },
      error: (err) => this.state.flashError(err, 'Failed to classify reply.'),
    });
  }

  sendRebuttal(): void {
    const req = this.selectedRequest();
    if (!req || this.rebuttalBody.trim().length < 10) return;
    this.api
      .sendRebuttal(req.id, `Re: Formal Data Deletion Request [${req.referenceId}]`, this.rebuttalBody.trim())
      .subscribe({
        next: () => {
          this.rebuttalBody = '';
          this.state.flashOk('Rebuttal sent.');
          this.state.reload();
        },
        error: (err) => this.state.flashError(err, 'Failed to send rebuttal.'),
      });
  }

  exportAuditCsv(): void {
    const headers = ['Reference', 'Broker', 'Status', 'Sent At', 'Deadline', 'Follow-Ups', 'Ticket ID'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...this.state.requests().map((r) =>
        [
          r.referenceId,
          this.state.brokerName(r.brokerId),
          r.status,
          r.sentAt ?? '',
          r.deadlineAt ?? '',
          r.followUpCount,
          r.brokerTicketId ?? '',
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'brokershield-removals.csv';
    a.click();
    URL.revokeObjectURL(url);
  }
}
