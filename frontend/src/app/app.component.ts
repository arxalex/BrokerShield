import { Component, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter } from 'rxjs';
import { ToastContainerComponent } from './components/toast-container/toast-container.component';
import { ApiService } from './services/api.service';
import { AppStateService } from './services/app-state.service';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [CommonModule, RouterOutlet, RouterLink, RouterLinkActive, ToastContainerComponent],
  templateUrl: './app.component.html',
  styleUrl: './app.component.css',
})
export class AppComponent implements OnInit {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  readonly state = inject(AppStateService);

  ngOnInit(): void {
    this.router.events
      .pipe(filter((e): e is NavigationEnd => e instanceof NavigationEnd))
      .subscribe(() => this.state.clearNotices());
    void this.state.ensureInitialized();
  }

  runInitialScan(): void {
    const member = this.state.scanPromptMember();
    if (!member) return;
    this.state.scanning.set(true);
    this.state.flashInfo(`Scanning ${this.state.brokers().length} data brokers for ${member.fullName}...`, 'Scan Started');
    this.api.runLiveScan(member.id).subscribe({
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

  logout(): void {
    this.api.logout().subscribe({
      next: () => {
        this.state.clearSession();
        this.state.flashInfo('You have been signed out.');
        this.router.navigateByUrl('/login');
      },
      error: () => {
        this.state.clearSession();
        this.router.navigateByUrl('/login');
      },
    });
  }
}
