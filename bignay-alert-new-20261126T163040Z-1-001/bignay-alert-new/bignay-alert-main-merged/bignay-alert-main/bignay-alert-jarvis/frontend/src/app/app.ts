import { CommonModule } from '@angular/common';
import { Component, OnInit, inject, signal } from '@angular/core';
import { ApiService } from './core/api.service';
import { isAdminRole as isAdminAccount } from './app-role-access';
import { AdminViewComponent } from './views/admin-view.component';
import { AuthViewComponent } from './views/auth-view.component';
import { ResidentViewComponent } from './views/resident-view.component';
import { ResponderViewComponent } from './views/responder-view.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [
    CommonModule,
    AuthViewComponent,
    ResidentViewComponent,
    ResponderViewComponent,
    AdminViewComponent,
  ],
  template: `
    <header class="topbar">
      <button type="button" class="topbar-brand" (click)="scrollTop()">
        Bignay Alert
      </button>

      <nav class="topbar-nav" aria-label="Primary navigation">
        @if (api.profile(); as user) {
          <span class="topbar-link active">{{ roleLabel(user.role) }}</span>
          <span class="topbar-link">{{ user.username }}</span>
          <span class="topbar-link">{{ user.zone_name }}</span>
          <span class="topbar-link tabular-nums">Unread Alerts ({{ api.unreadCount() }})</span>
        } @else {
          <span class="topbar-link active">Barangay Bignay Emergency Portal</span>
        }
      </nav>

      <div class="topbar-action">
        @if (api.profile()) {
          <button type="button" class="btn btn-outline btn-sm" (click)="api.logout()">
            Sign Out
          </button>
        } @else {
          <span style="font-size:13px; color:var(--text-muted); white-space:nowrap;">
            Emergency Hotline: <strong class="mono">911</strong>
          </span>
        }
      </div>
    </header>

    @if (booting()) {
      <div class="main-viewport">
        <div class="surface" style="color:var(--text-muted);">
          Loading Barangay Bignay Emergency Operations...
        </div>
      </div>
    } @else if (!api.profile()) {
      <app-auth-view />
    } @else if (isAdminRole(api.profile()?.role)) {
      <div class="desktop-admin-dashboard">
        <app-admin-view />
      </div>
      <main class="mobile-admin-notice">
        <section class="surface startup-message">
          <h1>Admin dashboard is designed for desktop</h1>
          <p>Open Bignay Alert on a larger screen to use the command center.</p>
        </section>
      </main>
    } @else if (api.profile()?.role === 'RESPONDER') {
      <app-responder-view />
    } @else {
      <app-resident-view />
    }
  `,
})
export class App implements OnInit {
  readonly api = inject(ApiService);
  readonly isAdminRole = isAdminAccount;
  readonly booting = signal(true);

  async ngOnInit(): Promise<void> {
    try {
      await this.api.bootstrap();
    } finally {
      this.booting.set(false);
    }
  }

  roleLabel(role: string): string {
    if (role === 'ADMINISTRATOR') return 'Command Center';
    if (role === 'RESPONDER') return 'Responder Console';
    return 'Resident Portal';
  }

  scrollTop(): void {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}
