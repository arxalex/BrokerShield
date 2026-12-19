import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { EMAIL_PROVIDER_PRESETS, EmailSettingsDto } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-email-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './email.component.html',
  styleUrl: './email.component.css',
})
export class EmailComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly testingEmail = signal(false);
  smtpPasswordInput = '';

  ngOnInit(): void {
    if (!this.state.emailSettings()) {
      this.api.getEmailSettings().subscribe({
        next: (s) => this.state.emailSettings.set(s),
        error: (err) => this.state.flashError(err, 'Could not load email settings.'),
      });
    }
  }

  get settings(): EmailSettingsDto | null {
    return this.state.emailSettings();
  }

  applyPreset(key: string): void {
    const cfg = this.state.emailSettings();
    const preset = EMAIL_PROVIDER_PRESETS[key];
    if (cfg && preset) {
      this.state.emailSettings.set({ ...cfg, providerKey: key, ...preset });
    }
  }

  testEmail(): void {
    const cfg = this.state.emailSettings();
    if (!cfg) return;
    this.testingEmail.set(true);
    const payload = this.smtpPasswordInput ? { ...cfg, smtpPassword: this.smtpPasswordInput } : cfg;
    this.api.testEmailSettings(payload).subscribe({
      next: (res) => {
        this.testingEmail.set(false);
        this.state.flashOk(res.summary);
      },
      error: (err) => {
        this.testingEmail.set(false);
        this.state.flashError(err, 'SMTP test failed.');
      },
    });
  }

  checkReplies(): void {
    this.state.checkingReplies.set(true);
    this.api.checkReplies().subscribe({
      next: (r) => {
        this.state.checkingReplies.set(false);
        this.state.flashOk(`Checked ${r.checkedMessages} message(s); matched ${r.matchedCount} reply(s).`);
        this.state.reload();
      },
      error: (err) => {
        this.state.checkingReplies.set(false);
        this.state.flashError(err, 'IMAP check failed.');
      },
    });
  }

  saveEmail(): void {
    const cfg = this.state.emailSettings();
    if (!cfg) return;
    const payload = this.smtpPasswordInput ? { ...cfg, smtpPassword: this.smtpPasswordInput } : cfg;
    this.api.saveEmailSettings(payload).subscribe({
      next: (updated) => {
        this.state.emailSettings.set(updated);
        this.smtpPasswordInput = '';
        this.state.flashOk('Email settings saved.');
      },
      error: (err) => this.state.flashError(err, 'Failed to save email settings.'),
    });
  }
}
