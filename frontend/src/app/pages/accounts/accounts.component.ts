import { Component, HostListener, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { JURISDICTION_OPTIONS } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-accounts-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './accounts.component.html',
  styleUrl: './accounts.component.css',
})
export class AccountsComponent {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly jurisdictions = JURISDICTION_OPTIONS;
  readonly showAddModal = signal(false);
  readonly saving = signal(false);

  newMember: {
    fullName: string;
    privacyEmail: string;
    password: string;
    role: 'admin' | 'member';
    jurisdiction: string;
  } = {
    fullName: '',
    privacyEmail: '',
    password: '',
    role: 'member',
    jurisdiction: 'US-CA',
  };

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.showAddModal() && !this.saving()) {
      this.closeAddModal();
    }
  }

  openAddModal(): void {
    this.resetForm();
    this.showAddModal.set(true);
  }

  closeAddModal(): void {
    this.showAddModal.set(false);
    this.resetForm();
  }

  private resetForm(): void {
    this.newMember = {
      fullName: '',
      privacyEmail: '',
      password: '',
      role: 'member',
      jurisdiction: 'US-CA',
    };
  }

  addMember(): void {
    if (this.saving()) return;
    this.saving.set(true);
    // Keep user accounts strictly separated: never prompt admin to scan for a newly added member.
    this.api.createMember(this.newMember).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeAddModal();
        this.state.flashOk('Account created. They can sign in to run their own scans and breach checks.');
        this.state.reload();
      },
      error: (err) => {
        this.saving.set(false);
        this.state.flashError(err, 'Failed to create account.');
      },
    });
  }

  deleteMember(id: string): void {
    this.api.deleteMember(id).subscribe({
      next: () => {
        this.state.flashInfo('Account removed from household.');
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Failed to remove account.'),
    });
  }
}
