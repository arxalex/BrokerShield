import { inject } from '@angular/core';
import { HttpErrorResponse, HttpInterceptorFn } from '@angular/common/http';
import { Router } from '@angular/router';
import { catchError, switchMap, throwError } from 'rxjs';
import { ApiService } from './api.service';
import { AppStateService } from './app-state.service';
import { NotificationService } from './notification.service';

const PUBLIC_AUTH_PATHS = new Set([
  '/api/auth/login',
  '/api/auth/onboarding',
  '/api/auth/refresh',
  '/api/auth/logout',
  '/api/auth/status',
]);

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  if (!req.url.startsWith('/api/')) {
    return next(req);
  }

  const api = inject(ApiService);
  const state = inject(AppStateService);
  const router = inject(Router);
  const notify = inject(NotificationService);

  const token = api.getAccessToken();
  const baseReq = req.clone({
    withCredentials: true,
    setHeaders: token && !req.headers.has('Authorization') ? { Authorization: `Bearer ${token}` } : {},
  });

  if (PUBLIC_AUTH_PATHS.has(req.url.split('?')[0] ?? '')) {
    return next(baseReq);
  }

  return next(baseReq).pipe(
    catchError((err: unknown) => {
      if (!(err instanceof HttpErrorResponse) || err.status !== 401) {
        return throwError(() => err);
      }

      // Attempt single-flight silent refresh via HttpOnly refresh cookie.
      return api.refreshAccessToken().pipe(
        switchMap((res) => {
          const retryReq = req.clone({
            withCredentials: true,
            setHeaders: { Authorization: `Bearer ${res.accessToken}` },
          });
          return next(retryReq);
        }),
        catchError((refreshErr) => {
          if (state.currentUser()) {
            state.clearSession();
            notify.warning('Your session expired. Please sign in again.', 'Session Expired');
            void router.navigateByUrl('/login');
          }
          return throwError(() => refreshErr);
        }),
      );
    }),
  );
};
