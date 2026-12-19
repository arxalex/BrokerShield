import { Routes } from '@angular/router';
import { adminGuard, authGuard, guestGuard } from './guards/auth.guards';

export const APP_ROUTES: Routes = [
  {
    path: 'onboarding',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/auth/auth.component').then((m) => m.AuthComponent),
  },
  {
    path: 'login',
    canActivate: [guestGuard],
    loadComponent: () => import('./pages/auth/auth.component').then((m) => m.AuthComponent),
  },
  {
    path: 'dashboard',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/dashboard/dashboard.component').then((m) => m.DashboardComponent),
  },
  {
    path: 'scans',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/scans/scans.component').then((m) => m.ScansComponent),
  },
  {
    path: 'breaches',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/breaches/breaches.component').then((m) => m.BreachesComponent),
  },
  {
    path: 'protection',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/protection/protection.component').then((m) => m.ProtectionComponent),
  },
  {
    path: 'account',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/account/account.component').then((m) => m.AccountComponent),
  },
  {
    path: 'accounts',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/accounts/accounts.component').then((m) => m.AccountsComponent),
  },
  {
    path: 'brokers',
    canActivate: [authGuard],
    loadComponent: () => import('./pages/brokers/brokers.component').then((m) => m.BrokersComponent),
  },
  {
    path: 'email',
    canActivate: [authGuard, adminGuard],
    loadComponent: () => import('./pages/email/email.component').then((m) => m.EmailComponent),
  },
  { path: '', redirectTo: 'dashboard', pathMatch: 'full' },
  { path: '**', redirectTo: 'dashboard' },
];
