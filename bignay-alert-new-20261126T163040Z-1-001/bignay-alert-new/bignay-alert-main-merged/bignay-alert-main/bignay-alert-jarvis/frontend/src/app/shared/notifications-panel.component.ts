import { CommonModule } from '@angular/common';
import { Component, inject } from '@angular/core';
import { ApiService } from '../core/api.service';

@Component({
  selector: 'app-notifications-panel',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="surface" style="display:flex; flex-direction:column; gap:16px;">
      <div class="section-header">
        <div>
          <h2 class="section-title">Notification Inbox</h2>
          <p class="section-subtitle">
            Personal alerts for incident updates, responder dispatch, and zone advisories ({{ api.unreadCount() }} unread)
          </p>
        </div>
        <button
          class="btn btn-outline btn-sm"
          type="button"
          (click)="api.markAllNotificationsRead()"
          [disabled]="api.unreadCount() === 0"
        >
          Mark All Read
        </button>
      </div>

      @if (api.notifications().length === 0) {
        <div style="color:var(--text-muted); font-size:14px; padding:12px 0;">
          No personal notifications yet. Updates on incidents, dispatches, and zone broadcasts appear here in real time.
        </div>
      } @else {
        <div class="divider-list">
          @for (n of api.notifications(); track n.id) {
            <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:14px;">
              <div>
                <div class="meta-line">
                  <span [class]="'status-text ' + (n.is_read ? 'status-muted' : 'status-critical')">
                    {{ n.is_read ? 'Read' : 'Unread' }}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{{ n.type }}</span>
                  <span aria-hidden="true">·</span>
                  <span class="mono">{{ n.created_at | date:'short' }}</span>
                </div>
                <div style="font-weight:700; margin-top:4px;">{{ n.title }}</div>
                <p style="color:var(--text-secondary); font-size:13.5px; margin-top:2px;">{{ n.message }}</p>
              </div>
              @if (!n.is_read) {
                <button
                  class="btn btn-outline btn-sm"
                  type="button"
                  (click)="api.markNotificationRead(n.id)"
                >
                  Mark Read
                </button>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class NotificationsPanelComponent {
  readonly api = inject(ApiService);
}
