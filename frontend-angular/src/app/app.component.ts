import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import {
  ApiService,
  EmailSettingsDto,
  FamilyMemberDto,
  RemovalRequestDto,
} from './services/api.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="layout">
      <aside class="sidebar">
        <h1 style="font-size: 18px; margin: 0 0 20px;">BrokerShield</h1>
        <nav style="display: flex; flex-direction: column; gap: 8px;">
          <button (click)="activeTab.set('dashboard')" [style.fontWeight]="activeTab() === 'dashboard' ? 700 : 500">
            Removal Dashboard
          </button>
          <button (click)="activeTab.set('accounts')" [style.fontWeight]="activeTab() === 'accounts' ? 700 : 500">
            Family Accounts
          </button>
          <button (click)="activeTab.set('email')" [style.fontWeight]="activeTab() === 'email' ? 700 : 500">
            Email Transport
          </button>
        </nav>
      </aside>

      <main class="content">
        @if (activeTab() === 'dashboard') {
          <div style="display: flex; justify-content: space-between; align-items: center; margin-bottom: 16px;">
            <h2>Removal Status Monitor</h2>
            <button class="btn-primary" (click)="chaseQuiet()">Chase Quiet Brokers</button>
          </div>
          <div class="panel">
            <p>
              Total: <strong>{{ requests().length }}</strong> ·
              Confirmed Removed: <strong>{{ removedCount() }}</strong> ·
              Pending / Action: <strong>{{ requests().length - removedCount() }}</strong>
            </p>
            <table class="data-table">
              <thead>
                <tr>
                  <th>Reference</th>
                  <th>Broker</th>
                  <th>Status</th>
                  <th>Follow-ups</th>
                  <th>Action</th>
                </tr>
              </thead>
              <tbody>
                @for (req of requests(); track req.id) {
                  <tr>
                    <td><code>{{ req.referenceId }}</code></td>
                    <td>{{ req.brokerId }}</td>
                    <td>{{ req.status }}</td>
                    <td>{{ req.followUpCount }}</td>
                    <td>
                      @if (req.status === 'queued') {
                        <button (click)="sendNow(req.id)">Send Request</button>
                      }
                    </td>
                  </tr>
                }
              </tbody>
            </table>
          </div>
        }

        @if (activeTab() === 'accounts') {
          <h2>Family Member Accounts</h2>
          <div class="panel">
            <form (ngSubmit)="addMember()" style="display: grid; gap: 10px; max-width: 480px;">
              <input [(ngModel)]="newMember.fullName" name="fullName" placeholder="Full Name" required />
              <input [(ngModel)]="newMember.privacyEmail" name="privacyEmail" placeholder="Dedicated Privacy Email" required />
              <select [(ngModel)]="newMember.jurisdiction" name="jurisdiction">
                <option value="US-CA">California (CCPA / CPRA)</option>
                <option value="EU">European Union (GDPR)</option>
                <option value="UK">United Kingdom (UK GDPR)</option>
                <option value="US-TX">Texas (TDPSA)</option>
              </select>
              <button class="btn-primary" type="submit">Add Family Member</button>
            </form>
          </div>
        }

        @if (activeTab() === 'email' && emailSettings()) {
          <h2>Email Transport & Server Mode</h2>
          <div class="panel" style="display: grid; gap: 12px; max-width: 560px;">
            <label>
              Transport Mode
              <select [(ngModel)]="emailSettings()!.mode">
                <option value="provider">External Email Provider (Gmail / Fastmail / Proton Bridge)</option>
                <option value="host_server">Existing Mail Server on Host (host.docker.internal)</option>
                <option value="container_mailserver">Bundled Container Mail Server (docker-mailserver)</option>
              </select>
            </label>
            <label>
              SMTP Host
              <input [(ngModel)]="emailSettings()!.smtpHost" />
            </label>
            <label>
              SMTP Port
              <input type="number" [(ngModel)]="emailSettings()!.smtpPort" />
            </label>
            <label>
              IMAP Host (BODY.PEEK enabled)
              <input [(ngModel)]="emailSettings()!.imapHost" />
            </label>
            <button class="btn-primary" (click)="saveEmail()">Save Transport Settings</button>
          </div>
        }
      </main>
    </div>
  `,
})
export class AppComponent implements OnInit {
  private readonly api = inject(ApiService);

  activeTab = signal<'dashboard' | 'accounts' | 'email'>('dashboard');
  members = signal<FamilyMemberDto[]>([]);
  requests = signal<RemovalRequestDto[]>([]);
  emailSettings = signal<EmailSettingsDto | null>(null);

  newMember = {
    fullName: '',
    relationship: 'Family',
    privacyEmail: '',
    jurisdiction: 'US-CA',
    city: '',
    region: '',
    aliases: [] as string[],
  };

  removedCount = computed(
    () => this.requests().filter((r) => r.status === 'confirmed_removed').length,
  );

  ngOnInit(): void {
    this.reload();
  }

  reload(): void {
    this.api.getMembers().subscribe((m) => this.members.set(m));
    this.api.getRequests().subscribe((r) => this.requests.set(r));
    this.api.getEmailSettings().subscribe((s) => this.emailSettings.set(s));
  }

  addMember(): void {
    if (!this.newMember.fullName || !this.newMember.privacyEmail) return;
    this.api.createMember(this.newMember).subscribe(() => {
      this.newMember.fullName = '';
      this.newMember.privacyEmail = '';
      this.reload();
    });
  }

  sendNow(id: string): void {
    this.api.sendRequest(id).subscribe(() => this.reload());
  }

  chaseQuiet(): void {
    this.api.chaseQuiet().subscribe(() => this.reload());
  }

  saveEmail(): void {
    const cfg = this.emailSettings();
    if (!cfg) return;
    this.api.saveEmailSettings(cfg).subscribe((updated) => this.emailSettings.set(updated));
  }
}
