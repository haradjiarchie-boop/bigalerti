import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import { Incident, IncidentPriority, IncidentType } from '../core/models';
import { BignayMapComponent } from '../shared/bignay-map.component';
import { IncidentDetailComponent } from '../shared/incident-detail.component';
import { NotificationsPanelComponent } from '../shared/notifications-panel.component';

type ResidentTab = 'sos' | 'incidents' | 'directory' | 'notifications' | 'profile';

@Component({
  selector: 'app-resident-view',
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
          <div class="sidebar-group-title">Resident Services</div>
          <div class="sidebar-list">
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'sos'" (click)="tab.set('sos')">
              <span>SOS &amp; Report</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'incidents'" (click)="tab.set('incidents')">
              <span>My Incidents</span>
              <span class="mono" style="font-size:12px;">{{ api.incidents().length }}</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'directory'" (click)="tab.set('directory')">
              <span>Evacuation &amp; Hotlines</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'notifications'" (click)="tab.set('notifications')">
              <span>Notifications</span>
              @if (api.unreadCount() > 0) {
                <span class="mono" style="font-size:12px; font-weight:700;">{{ api.unreadCount() }}</span>
              }
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'profile'" (click)="tab.set('profile')">
              <span>Profile &amp; ID</span>
            </button>
          </div>
        </div>

        <div style="border-top:1px solid var(--border-hairline); padding-top:14px;">
          <div style="font-size:12px; color:var(--text-muted);">Registered Zone</div>
          <div style="font-size:13px; font-weight:600; margin-top:2px;">{{ api.profile()?.zone_name }}</div>
          <div class="meta-line" style="margin-top:6px;">
            <span>ID:</span>
            <span [class]="'status-text ' + idStatusClass(api.profile()?.id_verification_status)">
              {{ api.profile()?.id_verification_status }}
            </span>
          </div>
        </div>
      </aside>

      <main class="main-viewport">
        @if (feedback()) {
          <div class="banner-success">{{ feedback() }}</div>
        }
        @if (error()) {
          <div class="banner-error">{{ error() }}</div>
        }

        @if (tab() === 'sos') {
          <!-- One-Tap SOS + Safety Check-In -->
          <div class="grid-split-main">
            <div style="display:flex; flex-direction:column; gap:18px;">
              <!-- Dominant One-Tap SOS Card -->
              <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
                <div class="section-header">
                  <div>
                    <h2 class="section-title">One-Tap SOS Emergency Dispatch</h2>
                    <p class="section-subtitle">
                      Acquires GPS coordinates automatically and alerts Barangay Bignay Command Center immediately.
                    </p>
                  </div>
                  <button type="button" class="btn btn-outline btn-sm" (click)="acquireGps()">
                    Refresh GPS
                  </button>
                </div>

                <div class="form-row-2">
                  <div class="field">
                    <label for="sos-type">Emergency Type</label>
                    <select id="sos-type" class="select" [(ngModel)]="sosType" name="sosType">
                      <option value="MEDICAL">Medical Emergency</option>
                      <option value="FIRE">Fire</option>
                      <option value="CRIME">Crime / Security</option>
                      <option value="FLOOD">Flood / Rescue</option>
                      <option value="ROAD_ACCIDENT">Road Accident</option>
                      <option value="OTHER">Other Emergency</option>
                    </select>
                  </div>
                  <div class="field">
                    <label for="sos-loc">Location / Landmark</label>
                    <input
                      id="sos-loc"
                      class="input"
                      type="text"
                      [(ngModel)]="sosLocation"
                      name="sosLocation"
                      placeholder="Street, Purok, or nearest landmark"
                    />
                  </div>
                </div>

                <div class="meta-line">
                  <span class="mono">Device GPS: {{ formLat ?? '—' }}, {{ formLng ?? '—' }}</span>
                  <span aria-hidden="true">·</span>
                  <span>{{ gpsNote() }}</span>
                </div>

                <button
                  type="button"
                  class="sos-trigger"
                  (click)="triggerSos()"
                  [disabled]="submitting()"
                >
                  <span>{{ submitting() ? 'Sending SOS Alert...' : 'SEND ONE-TAP SOS ALERT' }}</span>
                  <span style="font-size:13px; font-weight:600;">CRITICAL PRIORITY</span>
                </button>
              </div>

              <!-- Standard Incident Form with Photo Attachment -->
              <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
                <h2 class="section-title" style="font-size:18px;">Detailed Incident Report</h2>
                <form (ngSubmit)="submitStandardReport()" class="form-grid">
                  <div class="form-row-2">
                    <div class="field">
                      <label for="rep-type">Category</label>
                      <select id="rep-type" class="select" [(ngModel)]="report.incident_type" name="repType">
                        <option value="FIRE">Fire</option>
                        <option value="MEDICAL">Medical Emergency</option>
                        <option value="CRIME">Crime</option>
                        <option value="ROAD_ACCIDENT">Road Accident</option>
                        <option value="FLOOD">Flood</option>
                        <option value="OTHER">Other</option>
                      </select>
                    </div>
                    <div class="field">
                      <label for="rep-prio">Severity / Priority</label>
                      <select id="rep-prio" class="select" [(ngModel)]="report.priority" name="repPrio">
                        <option value="CRITICAL">Critical</option>
                        <option value="HIGH">High</option>
                        <option value="MEDIUM">Medium</option>
                        <option value="LOW">Low</option>
                      </select>
                    </div>
                  </div>
                  <div class="form-row-2">
                    <div class="field">
                      <label for="rep-zone">Zone / Purok</label>
                      <select id="rep-zone" class="select" [(ngModel)]="report.zone_id" name="repZone">
                        @for (z of api.zones(); track z.id) {
                          <option [value]="z.id">{{ z.name }}</option>
                        }
                      </select>
                    </div>
                    <div class="field">
                      <label for="rep-loc">Location Details</label>
                      <input id="rep-loc" class="input" type="text" [(ngModel)]="report.location" name="repLoc" required />
                    </div>
                  </div>
                  <div class="field">
                    <label for="rep-desc">Incident Description</label>
                    <textarea
                      id="rep-desc"
                      class="textarea"
                      [(ngModel)]="report.description"
                      name="repDesc"
                      required
                      placeholder="Describe hazards, number of people affected, or vehicle details..."
                    ></textarea>
                  </div>
                  <div class="field">
                    <label for="rep-photo">Scene Photo Attachment (Optional)</label>
                    <input id="rep-photo" type="file" accept="image/*" (change)="onPhotoSelected($event)" />
                    @if (report.photo_data) {
                      <img
                        [src]="report.photo_data"
                        alt="Incident upload preview"
                        referrerPolicy="no-referrer"
                        style="max-height:120px; border-radius:6px; border:1px solid var(--border-hairline); object-fit:cover; margin-top:6px;"
                      />
                    }
                  </div>
                  <button class="btn btn-primary" type="submit" [disabled]="submitting()">
                    Submit Incident Report
                  </button>
                </form>
              </div>
            </div>

            <!-- Right Column: Pin Confirmation Map + I'm Safe + Zone Advisories -->
            <div style="display:flex; flex-direction:column; gap:18px;">
              <div class="surface">
                <app-bignay-map
                  [zones]="api.zones()"
                  [incidents]="api.incidents()"
                  [responders]="api.responders()"
                  [evacuationCenters]="api.evacuationCenters()"
                  [pickMode]="true"
                  [pickedLat]="formLat"
                  [pickedLng]="formLng"
                  (coordinatePicked)="onCoordinatePicked($event)"
                />
              </div>

              <!-- I'm Safe Emergency Check-In -->
              <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
                <div style="display:flex; justify-content:space-between; align-items:center;">
                  <h3 style="font-size:16px;">Emergency Check-In</h3>
                  <span class="meta-line">
                    Last: <strong>{{ api.profile()?.last_safety_status || 'NONE' }}</strong>
                  </span>
                </div>
                <input
                  class="input"
                  type="text"
                  [(ngModel)]="checkInNote"
                  name="checkInNote"
                  placeholder="Optional family/status note..."
                  aria-label="Safety check-in note"
                />
                <div style="display:flex; gap:10px;">
                  <button type="button" class="btn btn-primary" style="flex:1;" (click)="sendCheckIn('SAFE')">
                    I'm Safe
                  </button>
                  <button type="button" class="btn btn-crimson" style="flex:1;" (click)="sendCheckIn('NEEDS_ASSISTANCE')">
                    Need Assistance
                  </button>
                </div>
              </div>

              <!-- Zone Advisories -->
              <div class="surface" style="display:flex; flex-direction:column; gap:10px;">
                <h3 style="font-size:16px;">Zone Alerts for {{ api.profile()?.zone_name }}</h3>
                @for (a of api.activeAnnouncements(); track a.id) {
                  <div style="border-top:1px solid var(--border-hairline); padding-top:8px;">
                    <div class="meta-line">
                      <span>{{ a.target_zone_name }}</span>
                      <span aria-hidden="true">·</span>
                      <span class="mono">{{ a.created_at | date:'shortTime' }}</span>
                    </div>
                    <div style="font-weight:700; font-size:14px;">{{ a.title }}</div>
                    <p style="font-size:13px; color:var(--text-secondary);">{{ a.message }}</p>
                  </div>
                }
              </div>
            </div>
          </div>
        }

        @if (tab() === 'incidents') {
          <div class="section-header">
            <div>
              <h2 class="section-title">My Incident History &amp; Live Responder Tracker</h2>
              <p class="section-subtitle">
                Track dispatch status, live responder distance/ETA, and message Command Center directly.
              </p>
            </div>
          </div>

          <div class="grid-split-main">
            <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
              @if (api.incidents().length === 0) {
                <p style="color:var(--text-muted);">You have not submitted any incidents yet.</p>
              } @else {
                <div class="table-wrap">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Type</th>
                        <th>Location</th>
                        <th>Status</th>
                        <th>Responder / ETA</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (inc of api.incidents(); track inc.id) {
                        <tr
                          style="cursor:pointer;"
                          [class.selected]="selectedIncident()?.id === inc.id"
                          (click)="selectedIncidentId.set(inc.id)"
                        >
                          <td class="mono">{{ inc.id }}</td>
                          <td>
                            <strong>{{ inc.incident_type }}</strong>
                            <div style="font-size:11.5px; color:var(--text-muted);">{{ inc.priority }}</div>
                          </td>
                          <td>{{ inc.location }}</td>
                          <td>
                            <span class="status-text">{{ inc.status }}</span>
                          </td>
                          <td class="tabular-nums">
                            @if (inc.assigned_responder_name) {
                              <div>{{ inc.assigned_responder_name }}</div>
                              <div style="font-size:12px; color:var(--text-muted);">
                                {{ inc.distance_km != null ? inc.distance_km + ' km' : '' }}
                                {{ inc.eta_minutes != null ? '· ~' + inc.eta_minutes + ' min' : '' }}
                              </div>
                            } @else {
                              <span style="color:var(--text-muted);">Awaiting dispatch</span>
                            }
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
              }

              @if (selectedIncident()) {
                <div style="margin-top:8px;">
                  <app-bignay-map
                    [zones]="api.zones()"
                    [incidents]="[selectedIncident()!]"
                    [responders]="api.responders()"
                    [evacuationCenters]="api.evacuationCenters()"
                    [selectedIncident]="selectedIncident()"
                  />
                </div>
              }
            </div>

            <app-incident-detail [incident]="selectedIncident()" />
          </div>
        }

        @if (tab() === 'directory') {
          <div class="grid-2">
            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h2 class="section-title">Evacuation Centers</h2>
              <div class="divider-list">
                @for (ec of api.evacuationCenters(); track ec.id) {
                  <div>
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:12px;">
                      <strong>{{ ec.name }}</strong>
                      <span [class]="'status-text ' + (ec.status === 'OPEN' ? 'status-nominal' : 'status-warning')">
                        {{ ec.status }}
                      </span>
                    </div>
                    <div class="meta-line" style="margin-top:4px;">
                      <span>{{ ec.address }}</span>
                      <span aria-hidden="true">·</span>
                      <span class="tabular-nums">Occupancy: {{ ec.occupancy }} / {{ ec.capacity }}</span>
                    </div>
                    <p style="font-size:13px; color:var(--text-secondary); margin-top:4px;">
                      {{ ec.amenities }} · Contact: {{ ec.contact_person }} ({{ ec.contact_number }})
                    </p>
                  </div>
                }
              </div>
            </div>

            <div style="display:flex; flex-direction:column; gap:18px;">
              <div class="surface">
                <app-bignay-map
                  [zones]="api.zones()"
                  [incidents]="[]"
                  [responders]="[]"
                  [evacuationCenters]="api.evacuationCenters()"
                />
              </div>

              <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
                <h2 class="section-title">Emergency Hotlines</h2>
                <div class="divider-list">
                  @for (h of api.hotlines(); track h.id) {
                    <div style="display:flex; justify-content:space-between; align-items:center; gap:12px;">
                      <div>
                        <div style="font-weight:700;">{{ h.name }}</div>
                        <div style="font-size:12.5px; color:var(--text-muted);">{{ h.description }}</div>
                      </div>
                      <div style="text-align:right;" class="mono">
                        <div>
                          <strong>{{ h.mobile || '—' }}</strong>
                          @if (h.mobile) {
                            <button type="button" class="btn btn-outline btn-sm" (click)="copyHotline(h.mobile)">
                              Copy
                            </button>
                          }
                        </div>
                        <div style="font-size:12px; color:var(--text-muted);">
                          {{ h.phone || '—' }}
                          @if (h.phone) {
                            <button type="button" class="btn btn-outline btn-sm" (click)="copyHotline(h.phone)">
                              Copy
                            </button>
                          }
                        </div>
                      </div>
                    </div>
                  }
                </div>
                @if (copiedHotline()) {
                  <div class="banner-success">{{ copiedHotline() }}</div>
                }
                @if (copyError()) {
                  <div class="banner-error">{{ copyError() }}</div>
                }
              </div>
            </div>
          </div>
        }

        @if (tab() === 'notifications') {
          <app-notifications-panel />
        }

        @if (tab() === 'profile') {
          <div class="grid-2">
            <!-- Profile, Emergency Contact & Privacy Permissions -->
            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h2 class="section-title">Profile, Emergency Contact &amp; Privacy</h2>
              <form (ngSubmit)="saveProfile()" class="form-grid">
                <div class="form-row-2">
                  <div class="field">
                    <label for="prof-phone">Contact Number</label>
                    <input id="prof-phone" class="input" type="text" [(ngModel)]="profEdit.contact_number" name="pPhone" />
                  </div>
                  <div class="field">
                    <label for="prof-zone">Assigned Zone</label>
                    <select id="prof-zone" class="select" [(ngModel)]="profEdit.zone_id" name="pZone">
                      @for (z of api.zones(); track z.id) {
                        <option [value]="z.id">{{ z.name }}</option>
                      }
                    </select>
                  </div>
                </div>
                <div class="field">
                  <label for="prof-addr">Home Address</label>
                  <input id="prof-addr" class="input" type="text" [(ngModel)]="profEdit.address" name="pAddr" />
                </div>
                <div class="form-row-2">
                  <div class="field">
                    <label for="prof-ec-name">Emergency Contact Person</label>
                    <input id="prof-ec-name" class="input" type="text" [(ngModel)]="profEdit.emergency_contact_name" name="pEcName" />
                  </div>
                  <div class="field">
                    <label for="prof-ec-num">Emergency Contact Number</label>
                    <input id="prof-ec-num" class="input" type="text" [(ngModel)]="profEdit.emergency_contact_number" name="pEcNum" />
                  </div>
                </div>

                <div style="display:flex; flex-direction:column; gap:8px; padding-top:6px;">
                  <label style="display:flex; align-items:center; gap:8px; font-size:13.5px;">
                    <input type="checkbox" [(ngModel)]="profEdit.location_permission" name="pLocPerm" />
                    Allow GPS location retrieval for SOS &amp; incident reporting
                  </label>
                  <label style="display:flex; align-items:center; gap:8px; font-size:13.5px;">
                    <input type="checkbox" [(ngModel)]="profEdit.notification_permission" name="pNotifPerm" />
                    Allow emergency push &amp; zone alert notifications
                  </label>
                  <label style="display:flex; align-items:center; gap:8px; font-size:13.5px;">
                    <input type="checkbox" [(ngModel)]="profEdit.privacy_consent" name="pPrivacy" />
                    Data Privacy Consent &amp; 12-month emergency log retention policy acknowledged
                  </label>
                </div>

                <button class="btn btn-primary" type="submit">Save Profile &amp; Preferences</button>
              </form>
            </div>

            <!-- Front & Back Resident ID Upload -->
            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <h2 class="section-title">Resident ID Verification</h2>
                <span [class]="'status-text ' + idStatusClass(api.profile()?.id_verification_status)">
                  {{ api.profile()?.id_verification_status }}
                </span>
              </div>
              <p style="font-size:13.5px; color:var(--text-secondary);">
                Upload clear photos of the front and back of your Barangay or Government ID for Command Center verification.
              </p>

              @if (api.profile()?.id_rejection_reason) {
                <div class="banner-error">
                  <strong>Rejection Reason:</strong> {{ api.profile()?.id_rejection_reason }}
                </div>
              }

              <div class="form-row-2">
                <div class="field">
                  <label for="id-front">Front of ID</label>
                  <input id="id-front" type="file" accept="image/jpeg,image/png,image/webp" (change)="onIdFileSelected($event, 'front')" />
                </div>
                <div class="field">
                  <label for="id-back">Back of ID</label>
                  <input id="id-back" type="file" accept="image/jpeg,image/png,image/webp" (change)="onIdFileSelected($event, 'back')" />
                </div>
              </div>

              <button
                type="button"
                class="btn btn-primary"
                (click)="submitIdDocs()"
                [disabled]="!idFrontPreview || !idBackPreview"
              >
                Upload Front &amp; Back ID for Review
              </button>
            </div>
          </div>
        }
      </main>
    </div>
  `,
})
export class ResidentViewComponent {
  readonly api = inject(ApiService);
  readonly tab = signal<ResidentTab>('sos');
  readonly submitting = signal(false);
  readonly feedback = signal('');
  readonly error = signal('');
  readonly gpsNote = signal('Detecting device location...');
  readonly selectedIncidentId = signal<string | null>(null);
  readonly copiedHotline = signal('');
  readonly copyError = signal('');

  readonly selectedIncident = computed<Incident | null>(() => {
    const list = this.api.incidents();
    const id = this.selectedIncidentId();
    if (id) return list.find((i) => i.id === id) || list[0] || null;
    return list[0] || null;
  });

  formLat: number | null = null;
  formLng: number | null = null;
  sosType: IncidentType = 'MEDICAL';
  sosLocation = '';
  checkInNote = '';

  report = {
    incident_type: 'FIRE' as IncidentType,
    priority: 'HIGH' as IncidentPriority,
    zone_id: 'zone-1',
    location: '',
    description: '',
    photo_data: '',
  };

  profEdit = {
    contact_number: '',
    address: '',
    zone_id: 'zone-1',
    emergency_contact_name: '',
    emergency_contact_number: '',
    location_permission: true,
    notification_permission: true,
    privacy_consent: true,
  };

  idFrontPreview = '';
  idBackPreview = '';

  constructor() {
    const p = this.api.profile();
    if (p) {
      this.sosLocation = p.address || p.zone_name;
      this.report.zone_id = p.zone_id || 'zone-1';
      this.profEdit = {
        contact_number: p.contact_number,
        address: p.address,
        zone_id: p.zone_id,
        emergency_contact_name: p.emergency_contact_name,
        emergency_contact_number: p.emergency_contact_number,
        location_permission: p.location_permission,
        notification_permission: p.notification_permission,
        privacy_consent: p.privacy_consent,
      };
    }
    void this.acquireGps();
  }

  async acquireGps(): Promise<void> {
    if (this.api.profile()?.location_permission === false) {
      this.formLat = null;
      this.formLng = null;
      this.gpsNote.set('Location access is disabled in your profile preferences.');
      return;
    }
    const coords = await this.api.getBrowserCoordinates(true);
    this.formLat = coords.lat;
    this.formLng = coords.lng;
    this.gpsNote.set(coords.message);
  }

  onCoordinatePicked(coords: { lat: number; lng: number }): void {
    this.formLat = coords.lat;
    this.formLng = coords.lng;
    this.gpsNote.set('Custom pin selected on Barangay Bignay map');
  }

  async triggerSos(): Promise<void> {
    this.error.set('');
    this.feedback.set('');
    this.submitting.set(true);
    try {
      await this.acquireGps();
      if (this.formLat === null || this.formLng === null) {
        this.error.set(this.gpsNote());
        return;
      }

      const p = this.api.profile();
      const location = this.sosLocation.trim() || p?.address || p?.zone_name || 'Current device location';
      const coordinates = `${this.formLat}, ${this.formLng}`;
      if (!window.confirm(`Send an SOS from ${location}?\n\nDetected GPS: ${coordinates}`)) return;

      const created = await this.api.createIncident({
        incident_type: this.sosType,
        priority: 'CRITICAL',
        description: `ONE-TAP SOS ALERT triggered by ${p?.username || 'Resident'} requiring immediate response.`,
        location,
        zone_id: p?.zone_id || 'zone-1',
        latitude: this.formLat,
        longitude: this.formLng,
        is_sos: true,
      });
      this.selectedIncidentId.set(created.id);
      this.feedback.set(`SOS Alert ${created.id} transmitted to Command Center.`);
      this.tab.set('incidents');
    } catch {
      this.error.set('Could not send SOS alert. Verify location field.');
    } finally {
      this.submitting.set(false);
    }
  }

  async copyHotline(number: string): Promise<void> {
    const value = number.trim();
    if (!value) return;
    this.copyError.set('');
    this.copiedHotline.set('');
    let copied = false;
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(value);
        copied = true;
      }
    } catch {
      copied = false;
    }

    if (!copied) {
      const input = document.createElement('textarea');
      input.value = value;
      input.setAttribute('readonly', '');
      input.style.position = 'fixed';
      input.style.opacity = '0';
      document.body.appendChild(input);
      input.select();
      try {
        copied = document.execCommand('copy');
      } catch {
        copied = false;
      } finally {
        input.remove();
      }
    }

    if (copied) {
      this.copiedHotline.set(`${value} copied to clipboard.`);
    } else {
      this.copyError.set('Could not copy the hotline number. Check clipboard permission and try again.');
    }
  }

  async submitStandardReport(): Promise<void> {
    this.error.set('');
    this.feedback.set('');
    this.submitting.set(true);
    try {
      const created = await this.api.createIncident({
        ...this.report,
        latitude: this.formLat,
        longitude: this.formLng,
        is_sos: false,
      });
      this.report.location = '';
      this.report.description = '';
      this.report.photo_data = '';
      this.selectedIncidentId.set(created.id);
      this.feedback.set(`Incident ${created.id} submitted successfully.`);
      this.tab.set('incidents');
    } catch {
      this.error.set('Please complete Location and Description.');
    } finally {
      this.submitting.set(false);
    }
  }

  async sendCheckIn(status: 'SAFE' | 'NEEDS_ASSISTANCE'): Promise<void> {
    this.feedback.set('');
    await this.api.submitSafetyCheckIn({
      status,
      note: this.checkInNote,
      latitude: this.formLat,
      longitude: this.formLng,
    });
    this.checkInNote = '';
    this.feedback.set(`Emergency check-in recorded as ${status}.`);
  }

  async saveProfile(): Promise<void> {
    this.feedback.set('');
    if (
      this.profEdit.notification_permission &&
      typeof Notification !== 'undefined' &&
      Notification.permission === 'default'
    ) {
      await Notification.requestPermission();
    }
    if (this.profEdit.notification_permission) {
      await this.api.subscribeToWebPush();
    }
    await this.api.updateProfile(this.profEdit);
    this.feedback.set('Profile and privacy preferences updated.');
  }

  onPhotoSelected(ev: Event): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      this.report.photo_data = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  }

  onIdFileSelected(ev: Event, side: 'front' | 'back'): void {
    const file = (ev.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result || '');
      if (side === 'front') this.idFrontPreview = res;
      else this.idBackPreview = res;
    };
    reader.readAsDataURL(file);
  }

  async submitIdDocs(): Promise<void> {
    this.error.set('');
    this.feedback.set('');
    try {
      await this.api.uploadResidentId(this.idFrontPreview, this.idBackPreview);
      this.feedback.set('Front & Back ID uploaded and queued for Administrator review.');
    } catch {
      this.error.set('Both Front and Back ID images are required.');
    }
  }

  idStatusClass(status?: string): string {
    if (status === 'VERIFIED') return 'status-nominal';
    if (status === 'REJECTED') return 'status-critical';
    if (status === 'PENDING') return 'status-warning';
    return 'status-muted';
  }
}
