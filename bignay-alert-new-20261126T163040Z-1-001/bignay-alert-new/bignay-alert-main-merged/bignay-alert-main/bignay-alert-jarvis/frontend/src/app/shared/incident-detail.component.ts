import { CommonModule } from '@angular/common';
import { Component, Input, OnChanges, SimpleChanges, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { Incident, IncidentMessage } from '../core/models';

@Component({
  selector: 'app-incident-detail',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    @if (incident) {
      <div class="surface" style="display:flex; flex-direction:column; gap:18px;">
        <div class="section-header">
          <div>
            <div class="meta-line">
              <span class="mono">Incident ID: {{ incident.id }}</span>
              <span aria-hidden="true">·</span>
              <span [class]="'status-text ' + priorityClass(incident.priority)">
                {{ incident.priority }}{{ incident.is_sos ? ' SOS' : '' }}
              </span>
              <span aria-hidden="true">·</span>
              <span>{{ incident.incident_type }}</span>
              <span aria-hidden="true">·</span>
              <span>{{ incident.zone_name }}</span>
            </div>
            <h3 style="font-size:18px; margin-top:4px;">{{ incident.location }}</h3>
          </div>
          <span [class]="'status-text ' + statusClass(incident.status)">
            Status: {{ incident.status }}
          </span>
        </div>

        <p style="color:var(--text-secondary);">{{ incident.description }}</p>

        <div class="meta-line">
          <span>Reporter: <strong>{{ incident.reporter }}</strong></span>
          <span aria-hidden="true">·</span>
          <span class="mono">
            GPS: {{ incident.latitude ?? '—' }}, {{ incident.longitude ?? '—' }}
          </span>
          <span aria-hidden="true">·</span>
          <span class="tabular-nums">Reported {{ incident.created_at | date:'short' }}</span>
        </div>

        @if (incident.photo_data) {
          <div>
            <div style="font-size:12.5px; font-weight:600; color:var(--text-muted); margin-bottom:6px;">
              Attached Scene Photo
            </div>
            <img
              [src]="incident.photo_data"
              alt="Incident scene attachment"
              referrerPolicy="no-referrer"
              style="max-width:100%; max-height:220px; border-radius:8px; border:1px solid var(--border-hairline); object-fit:cover;"
            />
          </div>
        }

        @if (incident.rejection_reason) {
          <div class="banner-error">
            <strong>Rejection Reason:</strong> {{ incident.rejection_reason }}
          </div>
        }
        @if (incident.cancellation_reason) {
          <div class="banner-warn">
            <strong>Cancellation Reason:</strong> {{ incident.cancellation_reason }}
          </div>
        }

        <!-- Live Assigned Responder Info -->
        @if (incident.assigned_responder_name) {
          <div class="surface-tight" style="background:var(--bg-canvas);">
            <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
              <div>
                <div style="font-size:12px; color:var(--text-muted);">Assigned Responder</div>
                <div style="font-weight:700; font-size:15px;">
                  {{ incident.assigned_responder_name }}
                </div>
                <div class="meta-line">
                  <span>{{ incident.assigned_responder_specialization }}</span>
                  <span aria-hidden="true">·</span>
                  <span class="mono">{{ incident.assigned_responder_contact }}</span>
                </div>
              </div>
              <div style="text-align:right;">
                <div class="mono" style="font-size:16px; font-weight:700;">
                  {{ incident.distance_km != null ? incident.distance_km + ' km' : '—' }}
                </div>
                <div style="font-size:12.5px; color:var(--text-muted);" class="tabular-nums">
                  {{ incident.eta_minutes != null ? 'ETA ~' + incident.eta_minutes + ' min' : 'ETA pending' }}
                </div>
              </div>
            </div>
          </div>
        }

        <!-- Status Timeline -->
        <div>
          <div style="font-size:13px; font-weight:700; margin-bottom:10px;">Incident Status Timeline</div>
          <div style="display:flex; flex-direction:column; gap:10px;">
            @for (step of incident.timeline; track $index) {
              <div style="display:flex; justify-content:space-between; gap:12px; font-size:13px; border-bottom:1px solid var(--border-hairline); padding-bottom:8px;">
                <div>
                  <strong>{{ step.status }}</strong>
                  <span style="color:var(--text-muted);"> by {{ step.actor }}</span>
                  <div style="color:var(--text-secondary);">{{ step.note }}</div>
                </div>
                <span class="mono" style="font-size:11.5px; color:var(--text-muted); white-space:nowrap;">
                  {{ step.timestamp | date:'shortTime' }}
                </span>
              </div>
            }
          </div>
        </div>

        <!-- Two-Way Messaging -->
        <div>
          <div style="font-size:13px; font-weight:700; margin-bottom:8px;">
            Two-Way Dispatch Messaging
          </div>
          <div
            style="max-height:190px; overflow-y:auto; display:flex; flex-direction:column; gap:8px; padding:10px; background:var(--bg-canvas); border:1px solid var(--border-hairline); border-radius:8px; margin-bottom:10px;"
          >
            @if (messages().length === 0) {
              <div style="font-size:13px; color:var(--text-muted);">
                No messages yet. Coordinate directly with Command Center or assigned responder.
              </div>
            }
            @for (m of messages(); track m.id) {
              <div style="font-size:13px;">
                <div class="meta-line">
                  <strong style="color:var(--text-primary);">{{ m.sender_username }}</strong>
                  <span>({{ m.sender_role }})</span>
                  <span aria-hidden="true">·</span>
                  <span class="mono">{{ m.created_at | date:'shortTime' }}</span>
                </div>
                <div style="color:var(--text-secondary); margin-top:2px;">{{ m.message }}</div>
              </div>
            }
          </div>
          <form (ngSubmit)="sendMessage()" style="display:flex; gap:8px;">
            <input
              class="input"
              type="text"
              [(ngModel)]="draftMessage"
              name="draftMessage"
              placeholder="Write update or instruction..."
              aria-label="Incident message"
            />
            <button class="btn btn-primary" type="submit" [disabled]="sending() || !draftMessage.trim()">
              Send
            </button>
          </form>
        </div>
      </div>
    } @else {
      <div class="surface" style="color:var(--text-muted); font-size:14px;">
        Select an incident to inspect its timeline, live responder tracking, and two-way messages.
      </div>
    }
  `,
})
export class IncidentDetailComponent implements OnChanges {
  private readonly api = inject(ApiService);

  @Input() incident: Incident | null = null;
  readonly messages = signal<IncidentMessage[]>([]);
  readonly sending = signal(false);
  draftMessage = '';

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['incident'] && this.incident) {
      void this.loadMessages(this.incident.id);
    }
  }

  async loadMessages(incidentId: string): Promise<void> {
    try {
      const list = await this.api.fetchIncidentMessages(incidentId);
      this.messages.set(list);
    } catch {
      this.messages.set([]);
    }
  }

  async sendMessage(): Promise<void> {
    if (!this.incident || !this.draftMessage.trim()) return;
    this.sending.set(true);
    try {
      const created = await this.api.sendIncidentMessage(this.incident.id, this.draftMessage);
      this.messages.update((list) => [...list, created]);
      this.draftMessage = '';
    } finally {
      this.sending.set(false);
    }
  }

  priorityClass(p: string): string {
    if (p === 'CRITICAL') return 'status-critical';
    if (p === 'HIGH') return 'status-warning';
    return 'status-info';
  }

  statusClass(s: string): string {
    if (s === 'COMPLETED') return 'status-nominal';
    if (s === 'REJECTED' || s === 'CANCELLED') return 'status-critical';
    if (s === 'EN_ROUTE' || s === 'ARRIVED' || s === 'ASSIGNED') return 'status-info';
    return 'status-warning';
  }
}
