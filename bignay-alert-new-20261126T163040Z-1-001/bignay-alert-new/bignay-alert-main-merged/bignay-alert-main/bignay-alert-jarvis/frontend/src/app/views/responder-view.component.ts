import { CommonModule } from '@angular/common';
import { Component, computed, inject, OnDestroy, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { Incident, ResponderProfile } from '../core/models';
import { BignayMapComponent } from '../shared/bignay-map.component';
import { IncidentDetailComponent } from '../shared/incident-detail.component';
import { NotificationsPanelComponent } from '../shared/notifications-panel.component';

type ResponderTab = 'missions' | 'gps' | 'notifications';

@Component({
  selector: 'app-responder-view',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    BignayMapComponent,
    IncidentDetailComponent,
    NotificationsPanelComponent,
  ],
  template: `
    <div class="workspace-shell">
      <aside class="sidebar">
        <div>
          <div class="sidebar-group-title">Responder Operations</div>
          <div class="sidebar-list">
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'missions'" (click)="tab.set('missions')">
              <span>Assigned Missions</span>
              <span class="mono" style="font-size:12px;">{{ api.incidents().length }}</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'gps'" (click)="tab.set('gps')">
              <span>Live GPS &amp; Map</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'notifications'" (click)="tab.set('notifications')">
              <span>Notifications</span>
              @if (api.unreadCount() > 0) {
                <span class="mono" style="font-size:12px; font-weight:700;">{{ api.unreadCount() }}</span>
              }
            </button>
          </div>
        </div>

        @if (api.myResponder(); as me) {
          <div style="border-top:1px solid var(--border-hairline); padding-top:14px;">
            <div style="font-size:12px; color:var(--text-muted);">Unit Specialization</div>
            <div style="font-weight:700; margin-top:2px;">{{ me.specialization }}</div>
            <div style="font-size:12.5px; color:var(--text-secondary); margin-top:4px;">{{ me.assigned_area }}</div>
            <div class="mono" style="font-size:11.5px; color:var(--text-muted); margin-top:6px;">
              GPS: {{ me.latitude }}, {{ me.longitude }}
            </div>
          </div>
        }
      </aside>

      <main class="main-viewport">
        <!-- Duty Status Bar -->
        @if (api.myResponder(); as me) {
          <div class="surface" style="display:flex; justify-content:space-between; align-items:center; gap:16px; flex-wrap:wrap;">
            <div>
              <div class="meta-line">
                <span>Responder Unit: <strong>{{ me.username }}</strong></span>
                <span aria-hidden="true">·</span>
                <span>{{ me.specialization }}</span>
                <span aria-hidden="true">·</span>
                <span class="mono">Last GPS sync: {{ me.location_updated_at | date:'shortTime' }}</span>
              </div>
              <h2 class="section-title" style="margin-top:4px;">Duty Availability &amp; Live Dispatch</h2>
            </div>

            <div class="segmented">
              @for (st of availabilities; track st) {
                <button
                  type="button"
                  class="seg-btn"
                  [class.active]="me.availability === st"
                  (click)="setAvailability(st)"
                >
                  {{ st }}
                </button>
              }
            </div>
          </div>
        }

        @if (feedback()) {
          <div class="banner-success">{{ feedback() }}</div>
        }

        @if (tab() === 'missions') {
          <div class="grid-split-main">
            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h3 class="section-title" style="font-size:18px;">Assigned Incidents</h3>
              @if (api.incidents().length === 0) {
                <p style="color:var(--text-muted); font-size:14px;">
                  No incidents currently assigned to your unit. Keep availability set to AVAILABLE for dispatch.
                </p>
              } @else {
                <div class="divider-list">
                  @for (inc of api.incidents(); track inc.id) {
                    <div
                      style="cursor:pointer;"
                      (click)="selectedIncidentId.set(inc.id)"
                    >
                      <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
                        <div>
                          <div class="meta-line">
                            <span class="mono">{{ inc.id }}</span>
                            <span aria-hidden="true">·</span>
                            <span [class]="'status-text ' + (inc.priority === 'CRITICAL' ? 'status-critical' : 'status-warning')">
                              {{ inc.priority }} {{ inc.incident_type }}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{{ inc.status }}</span>
                          </div>
                          <div style="font-weight:700; margin-top:4px;">{{ inc.location }}</div>
                          <p style="font-size:13px; color:var(--text-secondary); margin-top:2px;">{{ inc.description }}</p>
                          <div class="meta-line" style="margin-top:4px;">
                            <span class="tabular-nums">
                              {{ inc.distance_km != null ? inc.distance_km + ' km' : '—' }}
                              {{ inc.eta_minutes != null ? '· ETA ~' + inc.eta_minutes + ' min' : '' }}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div style="display:flex; flex-wrap:wrap; gap:8px; margin-top:10px;" (click)="$event.stopPropagation()">
                        @if (inc.status === 'ASSIGNED') {
                          <button type="button" class="btn btn-primary btn-sm" (click)="advanceStatus(inc, 'ACCEPTED')">
                            Accept Dispatch
                          </button>
                        }
                        @if (inc.status === 'ASSIGNED' || inc.status === 'ACCEPTED') {
                          <button type="button" class="btn btn-primary btn-sm" (click)="advanceStatus(inc, 'EN_ROUTE')">
                            En Route
                          </button>
                        }
                        @if (inc.status === 'EN_ROUTE') {
                          <button type="button" class="btn btn-primary btn-sm" (click)="advanceStatus(inc, 'ARRIVED')">
                            Arrived on Scene
                          </button>
                        }
                        @if (inc.status === 'ARRIVED' || inc.status === 'EN_ROUTE') {
                          <button type="button" class="btn btn-outline btn-sm" (click)="advanceStatus(inc, 'COMPLETED')">
                            Mark Completed
                          </button>
                        }
                      </div>
                    </div>
                  }
                </div>
              }
            </div>

            <app-incident-detail [incident]="selectedIncident()" />
          </div>
        }

        @if (tab() === 'gps') {
          <div class="grid-split-main">
            <div class="surface">
              <app-bignay-map
                [zones]="api.zones()"
                [incidents]="api.incidents()"
                [responders]="api.responders()"
                [evacuationCenters]="api.evacuationCenters()"
                [selectedIncident]="selectedIncident()"
                [pickMode]="true"
                [pickedLat]="api.myResponder()?.latitude ?? null"
                [pickedLng]="api.myResponder()?.longitude ?? null"
                (coordinatePicked)="onMapCoordinatePicked($event)"
              />
            </div>

            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h3 class="section-title" style="font-size:18px;">Update Responder GPS Location</h3>
              <p style="font-size:13.5px; color:var(--text-secondary);">
                Acquire your device GPS or click anywhere on the Barangay Bignay map to update your live position and recalculate incident ETA.
              </p>
              <div class="form-row-2">
                <div class="field">
                  <label for="resp-lat">Latitude</label>
                  <input id="resp-lat" class="input mono" type="number" step="0.000001" [(ngModel)]="manualLat" name="mLat" />
                </div>
                <div class="field">
                  <label for="resp-lng">Longitude</label>
                  <input id="resp-lng" class="input mono" type="number" step="0.000001" [(ngModel)]="manualLng" name="mLng" />
                </div>
              </div>
              <div style="display:flex; gap:10px; flex-wrap:wrap;">
                <button type="button" class="btn btn-outline" (click)="syncDeviceGps()">
                  Use Device GPS
                </button>
                <button type="button" class="btn btn-primary" (click)="saveManualGps()">
                  Save Coordinates
                </button>
              </div>
            </div>
          </div>
        }

        @if (tab() === 'notifications') {
          <div style="display:flex; flex-direction:column; gap:18px;">
            <app-notifications-panel />
            <div class="surface" style="display:flex; flex-direction:column; gap:10px;">
              <h3 class="section-title" style="font-size:17px;">Active Responder Advisories</h3>
              @for (a of api.activeAnnouncements(); track a.id) {
                <div style="border-top:1px solid var(--border-hairline); padding-top:10px;">
                  <div class="meta-line">
                    <span>{{ a.target_zone_name }}</span>
                    <span aria-hidden="true">·</span>
                    <span class="mono">{{ a.created_at | date:'short' }}</span>
                  </div>
                  <div style="font-weight:700;">{{ a.title }}</div>
                  <p style="font-size:13.5px; color:var(--text-secondary);">{{ a.message }}</p>
                </div>
              }
            </div>
          </div>
        }
      </main>
    </div>
  `,
})
export class ResponderViewComponent implements OnDestroy {
  readonly api = inject(ApiService);
  readonly tab = signal<ResponderTab>('missions');
  readonly feedback = signal('');
  readonly selectedIncidentId = signal<string | null>(null);
  readonly availabilities: ResponderProfile['availability'][] = [
    'AVAILABLE',
    'ASSIGNED',
    'RESPONDING',
    'OFFLINE',
  ];

  readonly selectedIncident = computed<Incident | null>(() => {
    const list = this.api.incidents();
    const id = this.selectedIncidentId();
    if (id) return list.find((i) => i.id === id) || list[0] || null;
    return list[0] || null;
  });

  manualLat = this.api.myResponder()?.latitude ?? 14.7468;
  manualLng = this.api.myResponder()?.longitude ?? 121.0051;
  private gpsWatchId: number | null = null;
  private lastGpsSentAt = 0;
  private lastGpsLat: number | null = null;
  private lastGpsLng: number | null = null;

  ngOnDestroy(): void {
    this.stopGpsWatch();
  }

  async setAvailability(st: ResponderProfile['availability']): Promise<void> {
    await this.api.updateMyAvailability(st);
    if (st === 'OFFLINE') {
      this.stopGpsWatch();
    } else {
      this.startGpsWatch();
    }
    this.feedback.set(`Availability updated to ${st}.`);
  }

  private startGpsWatch(): void {
    if (this.gpsWatchId != null || !navigator.geolocation) return;
    this.gpsWatchId = navigator.geolocation.watchPosition(
      (position) => {
        const now = Date.now();
        const lat = position.coords.latitude;
        const lng = position.coords.longitude;
        const movedMeters =
          this.lastGpsLat == null || this.lastGpsLng == null
            ? Number.POSITIVE_INFINITY
            : this.distanceMeters(this.lastGpsLat, this.lastGpsLng, lat, lng);
        if (now - this.lastGpsSentAt < 7000 && movedMeters < 10) return;
        this.lastGpsSentAt = now;
        this.lastGpsLat = lat;
        this.lastGpsLng = lng;
        void this.api.updateMyLocation(lat, lng, position.coords.accuracy)
          .catch(() => this.feedback.set('GPS update could not be sent. Manual GPS remains available.'));
      },
      (error) => {
        this.feedback.set(
          error.code === error.PERMISSION_DENIED
            ? 'Location permission denied. Use the manual or map GPS fallback.'
            : 'Device GPS is unavailable. Use the manual or map GPS fallback.',
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 3000 },
    );
  }

  private stopGpsWatch(): void {
    if (this.gpsWatchId != null) {
      navigator.geolocation.clearWatch(this.gpsWatchId);
      this.gpsWatchId = null;
    }
  }

  private distanceMeters(lat1: number, lon1: number, lat2: number, lon2: number): number {
    const toRad = (value: number) => (value * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371000 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  async advanceStatus(inc: Incident, status: string): Promise<void> {
    await this.api.updateIncidentStatus(inc.id, { status });
    await this.api.fetchMyResponder();
    this.feedback.set(`Incident ${inc.id} updated to ${status}.`);
  }

  async syncDeviceGps(): Promise<void> {
    const coords = await this.api.getBrowserCoordinates();
    this.manualLat = coords.lat;
    this.manualLng = coords.lng;
    await this.api.updateMyLocation(coords.lat, coords.lng);
    this.feedback.set(`GPS location updated (${coords.lat}, ${coords.lng}).`);
  }

  async onMapCoordinatePicked(coords: { lat: number; lng: number }): Promise<void> {
    this.manualLat = coords.lat;
    this.manualLng = coords.lng;
    await this.api.updateMyLocation(coords.lat, coords.lng);
    this.feedback.set(`Live unit position updated on map (${coords.lat}, ${coords.lng}).`);
  }

  async saveManualGps(): Promise<void> {
    await this.api.updateMyLocation(Number(this.manualLat), Number(this.manualLng));
    this.feedback.set(`GPS coordinates saved (${this.manualLat}, ${this.manualLng}).`);
  }
}
