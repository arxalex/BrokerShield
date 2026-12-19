import { Component, HostListener, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BROKER_CATEGORIES } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-brokers-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './brokers.component.html',
  styleUrl: './brokers.component.css',
})
export class BrokersComponent implements OnInit {
  private readonly api = inject(ApiService);
  readonly state = inject(AppStateService);

  readonly categories = BROKER_CATEGORIES;
  readonly showAddModal = signal(false);
  readonly saving = signal(false);
  syncUrl = '';

  newBroker = {
    name: '',
    privacyEmail: '',
    optOutUrl: '',
    category: 'People Search',
  };

  ngOnInit(): void {
    this.syncUrl = this.state.githubSyncUrl();
  }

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
    this.newBroker = { name: '', privacyEmail: '', optOutUrl: '', category: 'People Search' };
  }

  addBroker(): void {
    if (this.saving()) return;
    this.saving.set(true);
    this.api.createBroker(this.newBroker).subscribe({
      next: () => {
        this.saving.set(false);
        this.closeAddModal();
        this.state.flashOk('Broker added to catalog.');
        this.state.reload();
      },
      error: (err) => {
        this.saving.set(false);
        this.state.flashError(err, 'Failed to add broker.');
      },
    });
  }

  deleteBroker(id: string): void {
    this.api.deleteBroker(id).subscribe({
      next: () => {
        this.state.flashInfo('Broker deleted from catalog.');
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'Failed to delete broker.'),
    });
  }

  syncBrokers(): void {
    this.api.syncBrokers(this.syncUrl || this.state.githubSyncUrl()).subscribe({
      next: (r) => {
        this.state.flashOk(`Synced brokers (${r.addedCount} added, ${r.updatedCount} updated).`);
        this.state.reload();
      },
      error: (err) => this.state.flashError(err, 'GitHub sync failed.'),
    });
  }
}
