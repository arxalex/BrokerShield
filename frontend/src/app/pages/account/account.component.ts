import { Component, OnInit, effect, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { FamilyMemberDto, JURISDICTION_OPTIONS } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-account-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './account.component.html',
  styleUrl: './account.component.css',
})
export class AccountComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly jurisdictions = JURISDICTION_OPTIONS;
  readonly savingProfile = signal(false);

  profileForm = {
    fullName: '',
    privacyEmail: '',
    jurisdiction: 'US-CA',
    city: '',
    region: '',
    aliasesText: '',
    dateOfBirth: '',
    streetAddress: '',
    postalCode: '',
    phonesText: '',
    ipsText: '',
    ssnInput: '',
    passportInput: '',
    govIdInput: '',
    clearSsn: false,
    clearPassport: false,
    clearGovId: false,
  };

  constructor() {
    effect(() => {
      const user = this.state.currentUser();
      if (user) {
        this.syncFromUser(user);
      }
    });
  }

  ngOnInit(): void {
    const user = this.state.currentUser();
    if (user) {
      this.syncFromUser(user);
    }
  }

  private syncFromUser(user: FamilyMemberDto): void {
    const v = user.sensitiveIdentity ?? {};
    this.profileForm = {
      fullName: user.fullName,
      privacyEmail: user.privacyEmail,
      jurisdiction: user.jurisdiction,
      city: user.city || '',
      region: user.region || '',
      aliasesText: (user.aliases || []).join(', '),
      dateOfBirth: v.dateOfBirth || '',
      streetAddress: v.streetAddress || '',
      postalCode: v.postalCode || '',
      phonesText: (v.phones || []).join(', '),
      ipsText: (v.ips || []).join(', '),
      ssnInput: '',
      passportInput: '',
      govIdInput: '',
      clearSsn: false,
      clearPassport: false,
      clearGovId: false,
    };
  }

  saveProfile(): void {
    this.savingProfile.set(true);
    const splitCsv = (val: string) =>
      val
        .split(',')
        .map((x) => x.trim())
        .filter(Boolean);

    this.api
      .updateProfile({
        fullName: this.profileForm.fullName,
        privacyEmail: this.profileForm.privacyEmail,
        jurisdiction: this.profileForm.jurisdiction,
        city: this.profileForm.city,
        region: this.profileForm.region,
        aliases: splitCsv(this.profileForm.aliasesText),
        dateOfBirth: this.profileForm.dateOfBirth,
        streetAddress: this.profileForm.streetAddress,
        postalCode: this.profileForm.postalCode,
        phones: splitCsv(this.profileForm.phonesText),
        ips: splitCsv(this.profileForm.ipsText),
        ssnInput: this.profileForm.ssnInput || undefined,
        passportInput: this.profileForm.passportInput || undefined,
        govIdInput: this.profileForm.govIdInput || undefined,
        clearSsn: this.profileForm.clearSsn,
        clearPassport: this.profileForm.clearPassport,
        clearGovId: this.profileForm.clearGovId,
      })
      .subscribe({
        next: (res) => {
          this.savingProfile.set(false);
          this.state.currentUser.set(res.user);
          this.syncFromUser(res.user);
          this.state.flashOk('Account profile saved.');
          this.state.reload();
        },
        error: (err) => {
          this.savingProfile.set(false);
          this.state.flashError(err, 'Failed to save account profile.');
        },
      });
  }
}
