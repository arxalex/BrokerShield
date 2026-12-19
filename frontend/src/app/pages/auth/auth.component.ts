import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router } from '@angular/router';
import { JURISDICTION_OPTIONS } from '../../models/api.models';
import { ApiService } from '../../services/api.service';
import { AppStateService } from '../../services/app-state.service';

@Component({
  selector: 'app-auth-page',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './auth.component.html',
  styleUrl: './auth.component.css',
})
export class AuthComponent {
  private readonly api = inject(ApiService);
  private readonly router = inject(Router);
  readonly state = inject(AppStateService);

  readonly jurisdictions = JURISDICTION_OPTIONS;
  readonly submitting = signal(false);

  onboardForm = {
    fullName: '',
    privacyEmail: '',
    password: '',
    jurisdiction: 'US-CA',
  };

  loginForm = {
    email: '',
    password: '',
  };

  registerAdmin(): void {
    this.submitting.set(true);
    this.api.registerAdmin(this.onboardForm).subscribe({
      next: (res) => {
        this.submitting.set(false);
        this.state.setSession(res.accessToken || res.token, res.user, true);
        this.state.flashOk('Admin account created. Welcome to BrokerShield.');
        this.router.navigateByUrl('/dashboard');
      },
      error: (err) => {
        this.submitting.set(false);
        this.state.flashError(err, 'Could not create admin account.');
      },
    });
  }

  login(): void {
    this.submitting.set(true);
    this.api.login(this.loginForm.email, this.loginForm.password).subscribe({
      next: (res) => {
        this.submitting.set(false);
        this.state.setSession(res.accessToken || res.token, res.user, false);
        this.state.flashOk(`Signed in as ${res.user.fullName}.`);
        this.router.navigateByUrl('/dashboard');
      },
      error: (err) => {
        this.submitting.set(false);
        this.state.flashError(err, 'Invalid email or password.');
      },
    });
  }
}
