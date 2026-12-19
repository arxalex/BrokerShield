import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import {
  LocalLeakMatch,
  LocalScanTarget,
  computeSha1Hex,
  escapeCsvCell,
  maskLocalValue,
  parsePwnedPasswordRange,
  scanLocalTextForPii,
} from '../../lib/local-scanner';
import { BreachDetailDto, CatalogBreachEntryDto, CatalogResponseDto } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

interface FlattenedBreachRow {
  queryKey: string;
  queryType: string;
  breach: BreachDetailDto;
  resolved: boolean;
  checkedAt: string;
}

const CATEGORY_PATTERNS: Record<string, RegExp> = {
  ssn: /\b(social security|ssn|tax ?id|tin|national id)/i,
  passport_id: /\b(passport|driver'?s? licen[cs]e|government[- ]issued id|state id|id card)/i,
  dob: /\b(dates? of birth|birth ?date|dob\b|ages?\b)/i,
  address: /\b(physical address|home address|street address|postal code|zip code|cities|states\b)/i,
  phone: /\b(phone number|mobile number|telephone|sms\b)/i,
  financial: /\b(credit card|bank account|iban|financial|payment|income)/i,
  credentials: /\b(password|security question|session|credential|autofill)/i,
  medical: /\b(health data|medical|patient|prescription|biometric)/i,
};

@Component({
  selector: 'app-breaches-page',
  standalone: true,
  imports: [CommonModule, FormsModule, RouterLink],
  templateUrl: './breaches.component.html',
  styleUrl: './breaches.component.css',
})
export class BreachesComponent {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly breachTab = signal<'monitor' | 'catalog' | 'local'>('monitor');
  readonly selectedCategory = signal<string | null>(null);
  readonly checkingBreach = signal(false);
  readonly loadingCatalog = signal(false);
  readonly checkingPassword = signal(false);
  readonly catalog = signal<CatalogResponseDto | null>(null);

  breachQuery = '';
  breachQueryType = 'auto';
  catalogQuery = '';
  catalogCategory = 'all';

  localSsn = '';
  localGovId = '';
  localDob = '';
  localAddress = '';
  localText = '';
  readonly localMatches = signal<LocalLeakMatch[]>([]);
  readonly localScanExecuted = signal(false);

  passwordInput = '';
  readonly passwordCheckResult = signal<number | null>(null);

  readonly profileCoverage = computed(() => {
    const user = this.state.currentUser();
    const vault = user?.sensitiveIdentity ?? {};
    const onlineItems: string[] = [];
    if (user?.privacyEmail) onlineItems.push('Primary Email');
    if (user?.fullName) onlineItems.push('Full Name');
    if ((user?.aliases?.length ?? 0) > 0) onlineItems.push(`${user!.aliases.length} Alias(es) / Alt Email(s)`);
    if ((vault.phones?.length ?? 0) > 0) onlineItems.push(`${vault.phones!.length} Phone(s)`);
    if ((vault.ips?.length ?? 0) > 0) onlineItems.push(`${vault.ips!.length} IPv4(s)`);

    const localOnlyItems: string[] = [];
    if (vault.dateOfBirth) localOnlyItems.push('DOB');
    if (vault.streetAddress) localOnlyItems.push('Address');
    if (vault.ssn?.masked) localOnlyItems.push('SSN (hashed)');
    if (vault.passport?.masked) localOnlyItems.push('Passport (hashed)');
    if (vault.govId?.masked) localOnlyItems.push('Gov ID (hashed)');

    return { onlineItems, localOnlyItems };
  });

  readonly resolvedCount = computed(() => {
    const bState = this.state.breachState();
    if (!bState) return 0;
    let total = 0;
    for (const scan of bState.scans) {
      const key = (scan.query || scan.email).toLowerCase();
      const resolvedSet = new Set(bState.resolvedBreaches[key] ?? []);
      total += scan.breaches.filter((b) => resolvedSet.has(b.name)).length;
    }
    return total;
  });
  readonly totalStealerLogs = computed(
    () => (this.state.breachState()?.scans ?? []).reduce((sum, s) => sum + (s.stealerCount || 0), 0),
  );

  readonly allBreachRows = computed<FlattenedBreachRow[]>(() => {
    const breachState = this.state.breachState();
    if (!breachState) return [];
    const rows: FlattenedBreachRow[] = [];
    for (const scan of breachState.scans) {
      const key = (scan.query || scan.email).toLowerCase();
      const resolvedSet = new Set(breachState.resolvedBreaches[key] ?? []);
      for (const breach of scan.breaches) {
        rows.push({
          queryKey: scan.query || scan.email,
          queryType: scan.queryType,
          breach,
          resolved: resolvedSet.has(breach.name),
          checkedAt: scan.checkedAt,
        });
      }
    }
    return rows;
  });

  readonly filteredBreaches = computed(() => {
    const cat = this.selectedCategory();
    const rows = this.allBreachRows();
    if (!cat) return rows;
    const regex = CATEGORY_PATTERNS[cat];
    if (!regex) return rows;
    return rows.filter((r) => r.breach.exposedData.some((d) => regex.test(d)));
  });

  checkBreachManual(): void {
    if (!this.breachQuery.trim()) return;
    this.checkingBreach.set(true);
    this.api.checkBreaches(this.breachQuery.trim(), this.breachQueryType).subscribe({
      next: (breachState) => {
        this.checkingBreach.set(false);
        this.state.breachState.set(breachState);
        this.breachQuery = '';
        this.state.flashOk('Breach lookup completed.');
      },
      error: (err) => {
        this.checkingBreach.set(false);
        this.state.flashError(err, 'Breach lookup failed.');
      },
    });
  }

  scanProfileBreaches(): void {
    this.checkingBreach.set(true);
    this.api.scanProfileBreaches().subscribe({
      next: (breachState) => {
        this.checkingBreach.set(false);
        this.state.breachState.set(breachState);
        this.state.flashOk('Profile breach scan completed.');
      },
      error: (err) => {
        this.checkingBreach.set(false);
        this.state.flashError(err, 'Profile breach scan failed.');
      },
    });
  }

  toggleCategory(id: string): void {
    this.selectedCategory.set(this.selectedCategory() === id ? null : id);
  }

  toggleResolved(row: FlattenedBreachRow): void {
    this.api.toggleBreachResolved(row.queryKey, row.breach.name, !row.resolved).subscribe({
      next: (breachState) => this.state.breachState.set(breachState),
      error: (err) => this.state.flashError(err, 'Failed to update breach status.'),
    });
  }

  switchToCatalog(): void {
    this.breachTab.set('catalog');
    if (!this.catalog()) {
      this.loadCatalog();
    }
  }

  loadCatalog(): void {
    this.loadingCatalog.set(true);
    this.api.getBreachCatalog(this.catalogQuery, this.catalogCategory, 80).subscribe({
      next: (res) => {
        this.loadingCatalog.set(false);
        this.catalog.set(res);
      },
      error: (err) => {
        this.loadingCatalog.set(false);
        this.state.flashError(err, 'Failed to fetch global breach catalog.');
      },
    });
  }

  trackCatalog(entry: CatalogBreachEntryDto): void {
    this.api.trackCatalogBreach(entry).subscribe({
      next: (breachState) => {
        this.state.breachState.set(breachState);
        this.state.flashOk(`Added "${entry.title}" to your watchlist.`);
      },
      error: (err) => this.state.flashError(err, 'Failed to track breach.'),
    });
  }

  exportCsv(): void {
    const headers = ['Breach', 'Identifier', 'Type', 'Source', 'Year', 'Exposed Data', 'Status'];
    const lines = [
      headers.map(escapeCsvCell).join(','),
      ...this.filteredBreaches().map((r) =>
        [
          r.breach.name,
          r.queryKey,
          r.queryType,
          r.breach.source,
          r.breach.breachYear,
          r.breach.exposedData.join('; '),
          r.resolved ? 'Resolved' : 'Exposed',
        ]
          .map(escapeCsvCell)
          .join(','),
      ),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'brokershield-breaches.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  runLocalPiiScan(): void {
    const user = this.state.currentUser();
    if (!user) return;
    const vault = user.sensitiveIdentity ?? {};
    const targets: LocalScanTarget[] = [
      { label: 'Full Name', category: 'Identity', rawValue: user.fullName, maskedValue: user.fullName, kind: 'text' },
      { label: 'Email', category: 'Contact', rawValue: user.privacyEmail, maskedValue: user.privacyEmail, kind: 'text' },
    ];
    for (const alias of user.aliases ?? []) {
      targets.push({ label: 'Alias', category: 'Identity', rawValue: alias, maskedValue: alias, kind: 'text' });
    }
    if (vault.dateOfBirth) {
      targets.push({
        label: 'Date of Birth',
        category: 'DOB',
        rawValue: vault.dateOfBirth,
        maskedValue: `DOB (${vault.dateOfBirth.slice(0, 4)})`,
        kind: 'dob',
      });
    }
    if (vault.streetAddress) {
      targets.push({
        label: 'Street Address',
        category: 'Address',
        rawValue: vault.streetAddress,
        maskedValue: maskLocalValue(vault.streetAddress),
        kind: 'text',
      });
    }
    for (const phone of vault.phones ?? []) {
      targets.push({
        label: 'Phone',
        category: 'Phone',
        rawValue: phone,
        maskedValue: maskLocalValue(phone, 'phone'),
        kind: 'digits',
      });
    }
    if (this.localDob.trim()) {
      targets.push({
        label: 'Date of Birth (input)',
        category: 'DOB',
        rawValue: this.localDob.trim(),
        maskedValue: `DOB (${this.localDob.trim().slice(0, 4)})`,
        kind: 'dob',
      });
    }
    if (this.localAddress.trim()) {
      targets.push({
        label: 'Street Address (input)',
        category: 'Address',
        rawValue: this.localAddress.trim(),
        maskedValue: maskLocalValue(this.localAddress.trim()),
        kind: 'text',
      });
    }
    if (this.localSsn.trim()) {
      targets.push({
        label: 'SSN / Tax ID',
        category: 'SSN',
        rawValue: this.localSsn,
        maskedValue: maskLocalValue(this.localSsn, 'ssn'),
        kind: 'digits',
      });
    }
    if (this.localGovId.trim()) {
      targets.push({
        label: 'Passport / Gov ID',
        category: 'Passport / ID',
        rawValue: this.localGovId,
        maskedValue: maskLocalValue(this.localGovId, 'passport'),
        kind: 'text',
      });
    }
    this.localMatches.set(scanLocalTextForPii(this.localText, targets));
    this.localScanExecuted.set(true);
  }

  clearLocalScan(): void {
    this.localSsn = '';
    this.localGovId = '';
    this.localDob = '';
    this.localAddress = '';
    this.localText = '';
    this.localMatches.set([]);
    this.localScanExecuted.set(false);
  }

  async checkPasswordKAnon(): Promise<void> {
    if (!this.passwordInput) return;
    this.checkingPassword.set(true);
    this.passwordCheckResult.set(null);
    try {
      const digest = await computeSha1Hex(this.passwordInput);
      const prefix = digest.slice(0, 5);
      const suffix = digest.slice(5);
      this.api.getPasswordRange(prefix).subscribe({
        next: (res) => {
          this.checkingPassword.set(false);
          const count = parsePwnedPasswordRange(suffix, res.rangeText);
          this.passwordCheckResult.set(count);
          this.passwordInput = '';
          if (count > 0) {
            this.state.flashWarning(`Password appeared in ${count.toLocaleString()} breach records. Rotate it immediately.`);
          } else {
            this.state.flashOk('Password not found in known breach dumps.');
          }
        },
        error: (err) => {
          this.checkingPassword.set(false);
          this.state.flashError(err, 'Password check unavailable.');
        },
      });
    } catch {
      this.checkingPassword.set(false);
      this.state.flashError({ error: { detail: 'WebCrypto SHA-1 unavailable in this browser.' } }, 'Password check unavailable.');
    }
  }
}
