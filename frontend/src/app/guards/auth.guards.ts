import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AppStateService } from '../services/app-state.service';

export const authGuard: CanActivateFn = async () => {
  const state = inject(AppStateService);
  const router = inject(Router);
  await state.ensureInitialized();
  if (!state.hasAccounts()) {
    return router.createUrlTree(['/onboarding']);
  }
  if (!state.currentUser()) {
    return router.createUrlTree(['/login']);
  }
  return true;
};

export const guestGuard: CanActivateFn = async (_route, stateSnapshot) => {
  const state = inject(AppStateService);
  const router = inject(Router);
  await state.ensureInitialized();
  if (state.currentUser()) {
    return router.createUrlTree(['/dashboard']);
  }
  if (!state.hasAccounts() && stateSnapshot.url !== '/onboarding') {
    return router.createUrlTree(['/onboarding']);
  }
  if (state.hasAccounts() && stateSnapshot.url === '/onboarding') {
    return router.createUrlTree(['/login']);
  }
  return true;
};

export const adminGuard: CanActivateFn = async () => {
  const state = inject(AppStateService);
  const router = inject(Router);
  await state.ensureInitialized();
  if (!state.currentUser()) {
    return router.createUrlTree(['/login']);
  }
  if (state.currentUser()?.role !== 'admin') {
    return router.createUrlTree(['/dashboard']);
  }
  return true;
};
