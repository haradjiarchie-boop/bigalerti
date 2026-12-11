import { CommonModule } from '@angular/common';
import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';
import {
  Incident,
  RegistrationApplication,
  ResponderProfile,
  ResponseTimeMetric,
  RollCallSummary,
  StaffAccount,
  UserProfile,
} from '../core/models';
import { BignayMapComponent } from '../shared/bignay-map.component';
import { IncidentDetailComponent } from '../shared/incident-detail.component';
import { NotificationsPanelComponent } from '../shared/notifications-panel.component';

type AdminTab =
  | 'overview'
  | 'incidents'
  | 'responders'
  | 'residents'
  | 'zones'
  | 'facilities'
  | 'logs'
  | 'notifications';

@Component({
  selector: 'app-admin-view',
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
          <div class="sidebar-group-title">Command Center</div>
          <div class="sidebar-list">
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'overview'" (click)="tab.set('overview')">
              <span>Command Overview</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'incidents'" (click)="tab.set('incidents')">
              <span>Incidents &amp; Dispatch</span>
              <span class="mono" style="font-size:12px;">{{ api.incidents().length }}</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'responders'" (click)="tab.set('responders')">
              <span>Responders</span>
              <span class="mono" style="font-size:12px;">{{ api.responders().length }}</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'residents'" (click)="tab.set('residents')">
              <span>Residents &amp; IDs</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'zones'" (click)="tab.set('zones')">
              <span>Zones &amp; Alerts</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'facilities'" (click)="tab.set('facilities')">
              <span>Facilities &amp; Reports</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'logs'" (click)="tab.set('logs')">
              <span>Activity Logs</span>
            </button>
            <button type="button" class="sidebar-btn" [class.active]="tab() === 'notifications'" (click)="tab.set('notifications')">
              <span>Notifications</span>
              @if (api.unreadCount() > 0) {
                <span class="mono" style="font-size:12px; font-weight:700;">{{ api.unreadCount() }}</span>
              }
            </button>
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

        @if (tab() === 'overview') {
          <!-- 4-Column KPI Strip -->
          @if (api.stats(); as st) {
            <div class="kpi-grid">
              <div class="kpi-cell">
                <div class="kpi-label">Active Incidents</div>
                <div class="kpi-value">{{ st.active_incidents }}</div>
                <div class="kpi-note tabular-nums">{{ st.sos_incidents }} active SOS · {{ st.total_incidents }} total</div>
              </div>
              <div class="kpi-cell">
                <div class="kpi-label">Pending Verification</div>
                <div class="kpi-value">{{ st.pending_verification }}</div>
                <div class="kpi-note tabular-nums">{{ st.pending_id_verifications }} resident IDs waiting</div>
              </div>
              <div class="kpi-cell">
                <div class="kpi-label">Available Responders</div>
                <div class="kpi-value">{{ st.available_responders }} / {{ st.total_responders }}</div>
                <div class="kpi-note">Live GPS synced units</div>
              </div>
              <div class="kpi-cell">
                <div class="kpi-label">Evacuation Occupancy</div>
                <div class="kpi-value">{{ st.evacuation_occupancy }} / {{ st.evacuation_capacity }}</div>
                <div class="kpi-note">Across {{ api.evacuationCenters().length }} centers</div>
              </div>
            </div>
          }

          <div class="grid-split-main" style="margin-bottom:18px;">
            <div class="surface">
              <div style="display:flex;justify-content:space-between;align-items:center;gap:10px;">
                <h2 class="section-title" style="font-size:18px;">Zone Roll-Call</h2>
                <button type="button" class="btn btn-primary btn-sm" (click)="startRollCall()">
                  Start Roll-Call
                </button>
              </div>
              @for (summary of api.rollCallSummary(); track summary.zone_id) {
                <div style="border-top:1px solid var(--border-hairline);padding-top:10px;margin-top:8px;">
                  <strong>{{ summary.zone_name }}</strong>
                  <div class="meta-line">
                    <span>{{ summary.safe }} SAFE</span>
                    <span>{{ summary.needs_assistance }} NEEDS ASSISTANCE</span>
                    <span>{{ summary.unaccounted }} unaccounted</span>
                    <span>{{ summary.accounted_percentage }}% accounted</span>
                  </div>
                  @if (summary.event_ids.length > 0) {
                    <button type="button" class="btn btn-outline btn-sm" (click)="closeRollCall(summary.event_ids[0])">Close event</button>
                  }
                  @if (summary.unaccounted_residents.length > 0) {
                    <div style="font-size:12px;margin-top:6px;color:var(--text-secondary);">
                      Unaccounted: {{ unaccountedNames(summary) }}
                    </div>
                  }
                </div>
              }
            </div>
            <div class="surface">
              <h2 class="section-title" style="font-size:18px;">Response-Time Analytics</h2>
              <div class="table-wrap">
                <table class="data-table">
                  <thead><tr><th>Zone / Type</th><th>Report→Verify</th><th>Verify→Dispatch</th><th>Dispatch→Arrival</th><th>Total</th></tr></thead>
                  <tbody>
                    @for (row of api.responseAnalytics(); track row.zone_id + row.incident_type) {
                      <tr>
                        <td><strong>{{ row.incident_type }}</strong><div style="font-size:12px;">{{ row.zone_name }}</div></td>
                        <td>{{ durationLabel(row.report_to_verify) }}</td>
                        <td>{{ durationLabel(row.verify_to_dispatch) }}</td>
                        <td>{{ durationLabel(row.dispatch_to_arrival) }}</td>
                        <td>{{ durationLabel(row.total) }}</td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>
          </div>

          <div class="grid-split-main">
            <div class="surface">
              <app-bignay-map
                [zones]="api.zones()"
                [incidents]="api.incidents()"
                [responders]="api.responders()"
                [evacuationCenters]="api.evacuationCenters()"
                [selectedIncident]="selectedIncident()"
                (incidentSelected)="selectAndOpen($event)"
              />
            </div>

            <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
              <div style="display:flex; justify-content:space-between; align-items:center;">
                <h2 class="section-title" style="font-size:18px;">Live Incident Feed</h2>
                <button type="button" class="btn btn-outline btn-sm" (click)="tab.set('incidents')">
                  Open Dispatch
                </button>
              </div>
              <div class="divider-list">
                @for (inc of api.incidents().slice(0, 6); track inc.id) {
                  <div style="cursor:pointer;" (click)="selectAndOpen(inc)">
                    <div class="meta-line">
                      <span class="mono">{{ inc.id }}</span>
                      <span aria-hidden="true">·</span>
                      <span [class]="'status-text ' + (inc.priority === 'CRITICAL' ? 'status-critical' : 'status-warning')">
                        {{ inc.priority }}{{ inc.is_sos ? ' SOS' : '' }}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{{ inc.status }}</span>
                    </div>
                    <div style="font-weight:700; margin-top:2px;">{{ inc.incident_type }} — {{ inc.location }}</div>
                    <div class="meta-line" style="margin-top:2px;">
                      <span>Reporter: {{ inc.reporter }}</span>
                      <span aria-hidden="true">·</span>
                      <span>{{ inc.assigned_responder_name ? 'Unit: ' + inc.assigned_responder_name : 'Unassigned' }}</span>
                    </div>
                  </div>
                }
                </div>
              </div>
            </div>
        }

        @if (tab() === 'incidents') {
          <div class="section-header">
            <div>
              <h2 class="section-title">Incident Verification, Rejection &amp; Smart Dispatch</h2>
              <p class="section-subtitle">
                Search, filter, verify or reject reports, and assign the nearest qualified Barangay responder.
              </p>
            </div>
            <div style="display:flex; gap:8px;">
              <a class="btn btn-outline btn-sm" href="/api/reports/incidents/csv/" target="_blank">
                Export CSV
              </a>
              <button type="button" class="btn btn-outline btn-sm" (click)="printReport()">
                Print / PDF Report
              </button>
            </div>
          </div>

          <!-- Search & Filter Toolbar -->
          <div class="surface-tight" style="display:flex; flex-direction:column; gap:12px;">
            <div class="segmented">
              @for (st of statusFilters; track st.value) {
                <button
                  type="button"
                  class="seg-btn"
                  [class.active]="filterStatus === st.value"
                  (click)="filterStatus = st.value; onIncidentFiltersChanged()"
                >
                  {{ st.label }}
                </button>
              }
            </div>
            <div class="form-row-2" style="grid-template-columns: 2fr 1fr 1fr 1fr;">
              <input
                class="input"
                type="text"
                [(ngModel)]="searchQuery"
                (ngModelChange)="onIncidentFiltersChanged()"
                name="searchQuery"
                placeholder="Search ID, location, reporter, or description..."
              />
              <select class="select" [(ngModel)]="filterType" (ngModelChange)="onIncidentFiltersChanged()" name="filterType">
                <option value="">All Categories</option>
                <option value="FIRE">Fire</option>
                <option value="MEDICAL">Medical</option>
                <option value="CRIME">Crime</option>
                <option value="ROAD_ACCIDENT">Road Accident</option>
                <option value="FLOOD">Flood</option>
                <option value="OTHER">Other</option>
              </select>
              <select class="select" [(ngModel)]="filterPriority" (ngModelChange)="onIncidentFiltersChanged()" name="filterPriority">
                <option value="">All Priorities</option>
                <option value="CRITICAL">Critical</option>
                <option value="HIGH">High</option>
                <option value="MEDIUM">Medium</option>
                <option value="LOW">Low</option>
              </select>
              <select class="select" [(ngModel)]="filterZone" (ngModelChange)="onIncidentFiltersChanged()" name="filterZone">
                <option value="">All Zones</option>
                @for (z of api.zones(); track z.id) {
                  <option [value]="z.id">{{ z.code }} — {{ z.name }}</option>
                }
              </select>
            </div>
          </div>

          <div class="admin-incident-layout">
            <!-- Left: Incident History -->
            <div style="display:flex; flex-direction:column; gap:18px;">
              <div class="surface">
                <div class="table-wrap">
                  <table class="data-table">
                    <thead>
                      <tr>
                        <th>ID</th>
                        <th>Category / Priority</th>
                        <th>Location &amp; Zone</th>
                        <th>Status</th>
                        <th>Assigned Unit</th>
                      </tr>
                    </thead>
                    <tbody>
                      @for (inc of filteredIncidents(); track inc.id) {
                        <tr
                          style="cursor:pointer;"
                          [class.selected]="selectedIncident()?.id === inc.id"
                          (click)="selectIncident(inc)"
                        >
                          <td class="mono">{{ inc.id }}</td>
                          <td>
                            <strong>{{ inc.incident_type }}</strong>
                            <div class="meta-line">
                              <span [class]="'status-text ' + (inc.priority === 'CRITICAL' ? 'status-critical' : 'status-warning')">
                                {{ inc.priority }}
                              </span>
                              @if (inc.is_sos) {
                                <span>· SOS</span>
                              }
                              @if ((inc.reportCount || 1) > 1) {
                                <span>· {{ inc.reportCount }} reports</span>
                              }
                              @if (inc.priority_score != null) {
                                <span>· Score {{ inc.priority_score }}</span>
                              }
                            </div>
                          </td>
                          <td>
                            <div>{{ inc.location }}</div>
                            <div style="font-size:12px; color:var(--text-muted);">{{ inc.zone_name }}</div>
                          </td>
                          <td><span class="status-text">{{ inc.status }}</span></td>
                          <td class="tabular-nums">
                            @if (inc.assigned_responder_name) {
                              <div>{{ inc.assigned_responder_name }}</div>
                              <div style="font-size:12px; color:var(--text-muted);">
                                {{ inc.distance_km != null ? inc.distance_km + ' km · ~' + inc.eta_minutes + ' min' : '' }}
                              </div>
                            } @else {
                              <span style="color:var(--text-muted);">Unassigned</span>
                            }
                          </td>
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>
                <div class="meta-line" style="justify-content:space-between; margin-top:12px;">
                  <span>{{ api.incidentHistoryTotal() }} matching incidents · page {{ incidentPage() }}</span>
                  <div style="display:flex; gap:8px;">
                    <button
                      type="button"
                      class="btn btn-outline btn-sm"
                      (click)="changeIncidentPage(-1)"
                      [disabled]="incidentPage() <= 1"
                    >
                      Previous
                    </button>
                    <button
                      type="button"
                      class="btn btn-outline btn-sm"
                      (click)="changeIncidentPage(1)"
                      [disabled]="incidentPage() * incidentPageSize >= api.incidentHistoryTotal()"
                    >
                      Next
                    </button>
                  </div>
                </div>
              </div>
            </div>

            <div class="incident-review-column">
              <app-incident-detail [incident]="selectedIncident()" />

              <!-- Incident review actions stay beside the details being reviewed. -->
              <div class="surface incident-review-actions" style="display:flex; flex-direction:column; gap:16px;">
              @if (selectedIncident(); as inc) {
                <h3 style="font-size:17px;">Actions for {{ inc.id }}</h3>
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                  <button type="button" class="btn btn-outline btn-sm" (click)="setStatus(inc, 'UNDER_REVIEW')">
                    Mark Under Review
                  </button>
                  <button type="button" class="btn btn-primary btn-sm" (click)="setStatus(inc, 'VERIFIED')">
                    Verify Incident
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" (click)="setStatus(inc, 'COMPLETED')">
                    Mark Completed
                  </button>
                </div>
                <input
                  class="input"
                  type="text"
                  [(ngModel)]="reasonInput"
                  name="reasonInput"
                  placeholder="Reason required to reject or cancel..."
                />
                <div style="display:flex; flex-wrap:wrap; gap:8px;">
                  <button type="button" class="btn btn-crimson btn-sm" (click)="rejectIncident(inc)">
                    Reject Report
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" (click)="cancelIncident(inc)">
                    Cancel Report
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" (click)="setPriorityOverride(inc, 'pinned')">
                    Pin / Unpin
                  </button>
                  <button type="button" class="btn btn-outline btn-sm" (click)="setPriorityOverride(inc, 'escalated')">
                    Escalate
                  </button>
                </div>
                <div style="border-top:1px solid var(--border-hairline); padding-top:14px;">
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:10px;">
                    <strong style="font-size:14px;">Qualified &amp; Nearest Responders for {{ inc.incident_type }}</strong>
                    <button type="button" class="btn btn-outline btn-sm" (click)="loadCandidates(inc.id)">
                      Refresh Distances
                    </button>
                    @if (dispatchCandidates()[0]; as top) {
                      <button type="button" class="btn btn-primary btn-sm" (click)="assignUnit(inc.id, top.id)">
                        Assign Top Suggestion
                      </button>
                    }
                  </div>
                  <div class="table-wrap">
                    <table class="data-table">
                      <thead>
                        <tr>
                          <th>Responder</th>
                          <th>Qualification</th>
                          <th>Availability</th>
                          <th>Distance / ETA</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        @for (r of dispatchCandidates(); track r.id) {
                          <tr>
                            <td>
                              <strong>{{ r.username }}</strong>
                              <div style="font-size:12px; color:var(--text-muted);">{{ r.assigned_area }}</div>
                            </td>
                            <td>
                              {{ r.specialization }}
                              @if (r.is_qualified) {
                                <span class="status-text status-nominal"> · Match</span>
                              }
                            </td>
                            <td>{{ r.availability }}</td>
                            <td class="mono">
                              {{ r.distance_km != null ? r.distance_km + ' km · ~' + r.eta_minutes + ' min' : '—' }}
                            </td>
                            <td style="text-align:right;">
                              <button type="button" class="btn btn-primary btn-sm" (click)="assignUnit(inc.id, r.id)">
                                Assign &amp; Notify
                              </button>
                            </td>
                          </tr>
                        }
                      </tbody>
                    </table>
                  </div>
                </div>
              } @else {
                <p style="color:var(--text-muted);">Select an incident to review its status and dispatch responders.</p>
              }
              </div>
            </div>
          </div>
        }

        @if (tab() === 'responders') {
          <div class="grid-split-main">
            <div class="surface">
              <h2 class="section-title" style="margin-bottom:12px;">Responder Fleet &amp; Live GPS</h2>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Responder</th>
                      <th>Specialization</th>
                      <th>Area</th>
                      <th>Availability</th>
                      <th>GPS</th>
                      <th></th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (r of api.responders(); track r.id) {
                      <tr>
                        <td>
                          <strong>{{ r.username }}</strong>
                          <div class="mono" style="font-size:12px; color:var(--text-muted);">{{ r.contact_number }}</div>
                        </td>
                        <td>{{ r.specialization }}</td>
                        <td>{{ r.assigned_area }}</td>
                        <td><span class="status-text">{{ r.availability }}</span></td>
                        <td class="mono" style="font-size:12px;">{{ r.latitude }}, {{ r.longitude }}</td>
                        <td style="text-align:right;">
                          <button type="button" class="btn btn-outline btn-sm" (click)="deleteResponder(r.id)">
                            Remove
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>

            <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
              <h3 class="section-title" style="font-size:18px;">Register Responder Unit</h3>
              <form (ngSubmit)="addResponder()" class="form-grid">
                <div class="form-row-2">
                  <div class="field">
                    <label>Username</label>
                    <input class="input" type="text" [(ngModel)]="newResp.username" name="nrUser" required />
                  </div>
                  <div class="field">
                    <label>Password (8+ chars)</label>
                    <input class="input" type="password" [(ngModel)]="newResp.password" name="nrPass" required />
                  </div>
                </div>
                <div class="form-row-2">
                  <div class="field">
                    <label>Specialization</label>
                    <select class="select" [(ngModel)]="newResp.specialization" name="nrSpec">
                      <option value="MEDICAL">Medical</option>
                      <option value="FIRE">Fire</option>
                      <option value="POLICE">Police</option>
                      <option value="GENERAL">General</option>
                    </select>
                  </div>
                  <div class="field">
                    <label>Contact Number</label>
                    <input class="input" type="text" [(ngModel)]="newResp.contact_number" name="nrPhone" required />
                  </div>
                </div>
                <div class="field">
                  <label>Assigned Area</label>
                  <input class="input" type="text" [(ngModel)]="newResp.assigned_area" name="nrArea" />
                </div>
                <button class="btn btn-primary" type="submit">Create Responder Account</button>
              </form>
            </div>
          </div>
        }

        @if (tab() === 'residents') {
          <div class="surface" style="display:flex; flex-direction:column; gap:14px; margin-bottom:18px;">
            <div>
              <h2 class="section-title">Pending Resident Registration Applications</h2>
              <p class="section-subtitle">
                Review both ID images before creating and activating a resident account.
              </p>
            </div>
            @if (api.registrationApplications().length === 0) {
              <p style="color:var(--text-muted);">There are no registration applications waiting for review.</p>
            } @else {
              @for (application of api.registrationApplications(); track application.id) {
                <div class="surface-tight" style="display:flex; flex-direction:column; gap:12px;">
                  <div class="meta-line">
                    <strong>{{ application.username }}</strong>
                    <span>{{ application.email || 'No email' }}</span>
                    <span>{{ application.contact_number || 'No phone' }}</span>
                    <span>{{ application.zone_name }}</span>
                    <span>{{ application.address || 'No street address' }}</span>
                  </div>
                  <div class="form-row-2">
                    <div>
                      <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">Front ID</div>
                      <img [src]="application.id_front_data" alt="Registration front ID" referrerPolicy="no-referrer" style="width:100%; max-height:220px; object-fit:contain; border:1px solid var(--border-hairline);" />
                    </div>
                    <div>
                      <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">Back ID</div>
                      <img [src]="application.id_back_data" alt="Registration back ID" referrerPolicy="no-referrer" style="width:100%; max-height:220px; object-fit:contain; border:1px solid var(--border-hairline);" />
                    </div>
                  </div>
                  <div class="meta-line">
                    <span>Emergency contact: {{ application.emergency_contact_name || '—' }} ({{ application.emergency_contact_number || '—' }})</span>
                    <span>Submitted {{ application.created_at | date:'short' }}</span>
                  </div>
                  <input
                    class="input"
                    type="text"
                    [(ngModel)]="registrationRejectReason"
                    [name]="'registrationRejectReason-' + application.id"
                    placeholder="Rejection reason (required if rejecting)..."
                  />
                  <div style="display:flex; gap:8px;">
                    <button type="button" class="btn btn-primary btn-sm" (click)="approveRegistration(application)">
                      Approve and Create Account
                    </button>
                    <button type="button" class="btn btn-crimson btn-sm" (click)="rejectRegistration(application.id)">
                      Reject Application
                    </button>
                  </div>
                </div>
              }
            }
          </div>
          <div class="grid-split-main">
            <div class="surface">
              <h2 class="section-title" style="margin-bottom:12px;">Resident Accounts &amp; ID Verification</h2>
              <div class="table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th>Resident</th>
                      <th>Zone</th>
                      <th>ID Status</th>
                      <th>Safety Check-In</th>
                      <th>Account</th>
                    </tr>
                  </thead>
                  <tbody>
                    @for (res of api.residents(); track res.user_id) {
                      <tr
                        style="cursor:pointer;"
                        [class.selected]="selectedResident()?.user_id === res.user_id"
                        (click)="selectedResident.set(res)"
                      >
                        <td>
                          <strong>{{ res.username }}</strong>
                          <div style="font-size:12px; color:var(--text-muted);">{{ res.contact_number }}</div>
                        </td>
                        <td>{{ res.zone_name }}</td>
                        <td><span class="status-text">{{ res.id_verification_status }}</span></td>
                        <td>{{ res.last_safety_status }}</td>
                        <td>
                          <button
                            type="button"
                            class="btn btn-outline btn-sm"
                            (click)="$event.stopPropagation(); toggleResidentActive(res)"
                          >
                            {{ res.is_active ? 'Deactivate' : 'Activate' }}
                          </button>
                        </td>
                      </tr>
                    }
                  </tbody>
                </table>
              </div>
            </div>

            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              @if (selectedResident(); as res) {
                <h3 style="font-size:18px;">ID Inspection: {{ res.username }}</h3>
                <div class="meta-line">
                  <span>Status: <strong>{{ res.id_verification_status }}</strong></span>
                  <span aria-hidden="true">·</span>
                  <span>Emergency Contact: {{ res.emergency_contact_name || '—' }} ({{ res.emergency_contact_number || '—' }})</span>
                </div>
                <div class="form-row-2">
                  <div>
                    <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">Front ID</div>
                    @if (res.id_front_data) {
                      <img [src]="res.id_front_data" alt="Front ID" referrerPolicy="no-referrer" style="width:100%; border-radius:6px; border:1px solid var(--border-hairline);" />
                    } @else {
                      <div style="font-size:13px; color:var(--text-muted);">Not uploaded</div>
                    }
                  </div>
                  <div>
                    <div style="font-size:12px; color:var(--text-muted); margin-bottom:4px;">Back ID</div>
                    @if (res.id_back_data) {
                      <img [src]="res.id_back_data" alt="Back ID" referrerPolicy="no-referrer" style="width:100%; border-radius:6px; border:1px solid var(--border-hairline);" />
                    } @else {
                      <div style="font-size:13px; color:var(--text-muted);">Not uploaded</div>
                    }
                  </div>
                </div>
                <input
                  class="input"
                  type="text"
                  [(ngModel)]="idRejectReason"
                  name="idRejectReason"
                  placeholder="Rejection reason (required if rejecting)..."
                />
                <div style="display:flex; gap:10px;">
                  <button type="button" class="btn btn-primary" (click)="verifyId(res.user_id, 'VERIFIED')">
                    Approve ID
                  </button>
                  <button type="button" class="btn btn-crimson" (click)="verifyId(res.user_id, 'REJECTED')">
                    Reject ID
                  </button>
                </div>
              } @else {
                <p style="color:var(--text-muted);">Select a resident row to review uploaded ID documents and account details.</p>
              }
            </div>
          </div>
          <div class="surface" style="display:flex; flex-direction:column; gap:14px; margin-top:18px;">
            <div>
              <h2 class="section-title">Staff Accounts &amp; Role Management</h2>
              <p class="section-subtitle">
                Create administrator or responder accounts and manage staff access.
              </p>
            </div>
            <form (ngSubmit)="createStaffAccount()" class="form-grid">
              <div class="form-row-2">
                <div class="field">
                  <label>Username</label>
                  <input class="input" type="text" [(ngModel)]="newStaff.username" name="staffUsername" required />
                </div>
                <div class="field">
                  <label>Password (8+ chars)</label>
                  <input class="input" type="password" [(ngModel)]="newStaff.password" name="staffPassword" required />
                </div>
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label>Staff Role</label>
                  <select class="select" [(ngModel)]="newStaff.role" name="staffRole">
                    <option value="ADMINISTRATOR">Administrator</option>
                    <option value="RESPONDER">Responder</option>
                  </select>
                </div>
                <div class="field">
                  <label>Contact Number</label>
                  <input class="input" type="text" [(ngModel)]="newStaff.contact_number" name="staffContact" required />
                </div>
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label>Email</label>
                  <input class="input" type="email" [(ngModel)]="newStaff.email" name="staffEmail" />
                </div>
                @if (newStaff.role === 'RESPONDER') {
                  <div class="field">
                    <label>Specialization</label>
                    <select class="select" [(ngModel)]="newStaff.specialization" name="staffSpecialization">
                      <option value="MEDICAL">Medical</option>
                      <option value="FIRE">Fire</option>
                      <option value="POLICE">Police</option>
                      <option value="GENERAL">General</option>
                    </select>
                  </div>
                }
              </div>
              <div class="field">
                <label>Assigned Area</label>
                <input class="input" type="text" [(ngModel)]="newStaff.assigned_area" name="staffArea" />
              </div>
              <button class="btn btn-primary" type="submit">Create Staff Account</button>
            </form>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Staff</th>
                    <th>Contact</th>
                    <th>Role</th>
                    <th>Account</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  @for (staff of api.staffAccounts(); track staff.user_id) {
                    <tr>
                      <td><strong>{{ staff.username }}</strong></td>
                      <td>
                        <input
                          class="input"
                          type="text"
                          [(ngModel)]="staffContactDraft[staff.user_id]"
                          [name]="'staff-contact-' + staff.user_id"
                          aria-label="Staff contact number"
                        />
                      </td>
                      <td>
                        <select
                          class="select"
                          [(ngModel)]="staffRoleDraft[staff.user_id]"
                          [name]="'staff-role-' + staff.user_id"
                          aria-label="Staff role"
                        >
                          <option value="ADMINISTRATOR">Administrator</option>
                          <option value="RESPONDER">Responder</option>
                        </select>
                      </td>
                      <td>{{ staff.is_active ? 'Active' : 'Inactive' }}</td>
                      <td>
                        <div style="display:flex; gap:8px; flex-wrap:wrap;">
                          <button
                            type="button"
                            class="btn btn-outline btn-sm"
                            [disabled]="staff.user_id === api.profile()?.user_id"
                            (click)="updateStaffAccount(staff)"
                          >
                            Save
                          </button>
                          <button
                            type="button"
                            class="btn btn-outline btn-sm"
                            [disabled]="staff.user_id === api.profile()?.user_id"
                            (click)="toggleStaffAccount(staff)"
                          >
                            {{ staff.is_active ? 'Deactivate' : 'Activate' }}
                          </button>
                        </div>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        @if (tab() === 'zones') {
          <div class="grid-2">
            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h2 class="section-title">Publish Zone-Based Alert / Announcement</h2>
              <form (ngSubmit)="publishAnnouncement()" class="form-grid">
                <div class="field">
                  <label>Alert Title</label>
                  <input class="input" type="text" [(ngModel)]="newAnn.title" name="naTitle" required />
                </div>
                <div class="form-row-2">
                  <div class="field">
                    <label>Target Audience</label>
                    <select class="select" [(ngModel)]="newAnn.target_audience" name="naAud">
                      <option value="ALL">Everyone</option>
                      <option value="RESIDENTS">Residents Only</option>
                      <option value="RESPONDERS">Responders Only</option>
                    </select>
                  </div>
                  <div class="field">
                    <label>Target Geographic Zone</label>
                    <select class="select" [(ngModel)]="newAnn.target_zone_id" name="naZone">
                      <option value="">All Barangay Zones</option>
                      @for (z of api.zones(); track z.id) {
                        <option [value]="z.id">{{ z.name }}</option>
                      }
                    </select>
                  </div>
                </div>
                <div class="field">
                  <label>Alert Message</label>
                  <textarea class="textarea" [(ngModel)]="newAnn.message" name="naMsg" required></textarea>
                </div>
                <button class="btn btn-primary" type="submit">Broadcast Alert &amp; Notify Zone</button>
              </form>

              <div class="divider-list" style="margin-top:8px;">
                @for (a of api.announcements(); track a.id) {
                  <div style="display:flex; justify-content:space-between; align-items:flex-start; gap:12px;">
                    <div>
                      <div class="meta-line">
                        <span>{{ a.target_audience }}</span>
                        <span aria-hidden="true">·</span>
                        <span>{{ a.target_zone_name }}</span>
                        <span aria-hidden="true">·</span>
                        <span [class]="'status-text ' + (a.is_active ? 'status-nominal' : 'status-muted')">
                          {{ a.is_active ? 'ACTIVE' : 'INACTIVE' }}
                        </span>
                      </div>
                      <div style="font-weight:700; margin-top:2px;">{{ a.title }}</div>
                      <p style="font-size:13px; color:var(--text-secondary);">{{ a.message }}</p>
                    </div>
                    <div style="display:flex; gap:6px;">
                      <button type="button" class="btn btn-outline btn-sm" (click)="api.toggleAnnouncement(a.id, !a.is_active)">
                        {{ a.is_active ? 'Deactivate' : 'Activate' }}
                      </button>
                      <button type="button" class="btn btn-outline btn-sm" (click)="api.deleteAnnouncement(a.id)">
                        Delete
                      </button>
                    </div>
                  </div>
                }
              </div>
            </div>

            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h2 class="section-title">Geographic Zones</h2>
              <form (ngSubmit)="addZone()" class="form-grid">
                <div class="form-row-2">
                  <div class="field">
                    <label>Zone Name</label>
                    <input class="input" type="text" [(ngModel)]="newZone.name" name="nzName" required />
                  </div>
                  <div class="field">
                    <label>Risk Level</label>
                    <select class="select" [(ngModel)]="newZone.risk_level" name="nzRisk">
                      <option value="LOW">Low</option>
                      <option value="MODERATE">Moderate</option>
                      <option value="HIGH">High (Flood / Hazard)</option>
                    </select>
                  </div>
                </div>
                <button class="btn btn-outline" type="submit">Add Barangay Zone</button>
              </form>
              <div class="divider-list">
                @for (z of api.zones(); track z.id) {
                  <div>
                    <div style="display:flex; justify-content:space-between;">
                      <strong>{{ z.code }} · {{ z.name }}</strong>
                      <span class="status-text">{{ z.risk_level }} RISK</span>
                    </div>
                    <div style="font-size:13px; color:var(--text-secondary);">{{ z.description }}</div>
                  </div>
                }
              </div>
            </div>
          </div>
        }

        @if (tab() === 'facilities') {
          <div class="grid-2">
            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h2 class="section-title">Evacuation Center Management</h2>
              <div class="divider-list">
                @for (ec of api.evacuationCenters(); track ec.id) {
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:12px; flex-wrap:wrap;">
                    <div>
                      <strong>{{ ec.name }}</strong>
                      <div class="meta-line">
                        <span>{{ ec.address }}</span>
                        <span aria-hidden="true">·</span>
                        <span class="tabular-nums">{{ ec.occupancy }} / {{ ec.capacity }}</span>
                      </div>
                    </div>
                    <div style="display:flex; align-items:center; gap:8px;">
                      <button
                        type="button"
                        class="btn btn-outline btn-sm"
                        (click)="api.updateEvacuationCenter(ec.id, { occupancy: ec.occupancy + 10 })"
                      >
                        +10 Evacuees
                      </button>
                      <button
                        type="button"
                        class="btn btn-outline btn-sm"
                        (click)="api.updateEvacuationCenter(ec.id, { status: ec.status === 'OPEN' ? 'STANDBY' : 'OPEN' })"
                      >
                        {{ ec.status }}
                      </button>
                    </div>
                  </div>
                }
              </div>
            </div>

            <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
              <h2 class="section-title">Emergency Hotline Directory</h2>
              <form (ngSubmit)="addHotline()" class="form-grid">
                <div class="form-row-2">
                  <div class="field">
                    <label>Agency / Desk Name</label>
                    <input class="input" type="text" [(ngModel)]="newHotline.name" name="nhName" required />
                  </div>
                  <div class="field">
                    <label>Mobile / Shortcode</label>
                    <input class="input" type="text" [(ngModel)]="newHotline.mobile" name="nhMob" required />
                  </div>
                </div>
                <button class="btn btn-primary" type="submit">Add Hotline</button>
              </form>
              <div class="divider-list">
                @for (h of api.hotlines(); track h.id) {
                  <div style="display:flex; justify-content:space-between; align-items:center; gap:10px;">
                    <div>
                      <strong>{{ h.name }}</strong>
                      <div class="mono" style="font-size:12.5px; color:var(--text-muted);">{{ h.mobile }} · {{ h.phone }}</div>
                    </div>
                    <button type="button" class="btn btn-outline btn-sm" (click)="api.deleteHotline(h.id)">
                      Delete
                    </button>
                  </div>
                }
              </div>
            </div>
          </div>
        }

        @if (tab() === 'logs') {
          <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
            <div>
              <h2 class="section-title">System Activity Audit Logs</h2>
              <p class="section-subtitle">
                Administrator-only audit ledger recording user, incident, responder, ID verification, and announcement actions.
              </p>
            </div>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Timestamp</th>
                    <th>Actor</th>
                    <th>Action</th>
                    <th>Description</th>
                    <th>Record ID</th>
                  </tr>
                </thead>
                <tbody>
                  @for (log of api.activityLogs(); track log.id) {
                    <tr>
                      <td class="mono" style="font-size:12px; white-space:nowrap;">{{ log.timestamp | date:'short' }}</td>
                      <td>{{ log.user || 'system' }}</td>
                      <td class="mono" style="font-size:12px;">{{ log.action }}</td>
                      <td>{{ log.description }}</td>
                      <td class="mono" style="font-size:12px;">{{ log.related_record_id || '—' }}</td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        }

        @if (tab() === 'notifications') {
          <app-notifications-panel />
        }
      </main>
    </div>
  `,
})
export class AdminViewComponent {
  readonly api = inject(ApiService);
  readonly tab = signal<AdminTab>('overview');
  readonly feedback = signal('');
  readonly error = signal('');
  readonly selectedIncidentId = signal<string | null>(null);
  readonly dispatchCandidates = signal<ResponderProfile[]>([]);
  readonly selectedResident = signal<UserProfile | null>(null);
  readonly incidentPage = signal(1);
  readonly incidentPageSize = 25;
  staffRoleDraft: Record<string, StaffAccount['role']> = {};
  staffContactDraft: Record<string, string> = {};

  searchQuery = '';
  filterStatus = '';
  filterType = '';
  filterPriority = '';
  filterZone = '';
  reasonInput = '';
  idRejectReason = '';
  registrationRejectReason = '';
  private incidentFilterTimer: ReturnType<typeof setTimeout> | null = null;

  readonly statusFilters = [
    { label: 'All', value: '' },
    { label: 'Submitted', value: 'SUBMITTED' },
    { label: 'Verified', value: 'VERIFIED' },
    { label: 'Assigned', value: 'ASSIGNED' },
    { label: 'En Route', value: 'EN_ROUTE' },
    { label: 'Completed', value: 'COMPLETED' },
    { label: 'Rejected', value: 'REJECTED' },
  ];

  readonly selectedIncident = computed<Incident | null>(() => {
    const list = this.api.incidents();
    const id = this.selectedIncidentId();
    if (id) return list.find((i) => i.id === id) || list[0] || null;
    return list[0] || null;
  });

  readonly filteredIncidents = computed<Incident[]>(() => {
    return this.api.incidentHistory();
  });

  newResp = {
    username: '',
    password: '',
    specialization: 'GENERAL',
    contact_number: '',
    assigned_area: '',
  };

  newAnn = {
    title: '',
    message: '',
    target_audience: 'ALL',
    target_zone_id: '',
    is_active: true,
  };

  newZone = {
    name: '',
    risk_level: 'LOW' as 'LOW' | 'MODERATE' | 'HIGH',
  };

  newHotline = {
    name: '',
    mobile: '',
  };

  newStaff: {
    username: string;
    password: string;
    role: StaffAccount['role'];
    email: string;
    contact_number: string;
    specialization: string;
    assigned_area: string;
  } = {
    username: '',
    password: '',
    role: 'ADMINISTRATOR',
    email: '',
    contact_number: '',
    specialization: 'GENERAL',
    assigned_area: 'Barangay Bignay',
  };

  constructor() {
    void this.loadIncidentPage();
    void this.api.fetchRollCallSummary();
    void this.api.fetchResponseAnalytics();
    for (const staff of this.api.staffAccounts()) {
      this.staffRoleDraft[staff.user_id] = staff.role;
      this.staffContactDraft[staff.user_id] = staff.contact_number;
    }
  }

  async startRollCall(): Promise<void> {
    await this.api.startRollCall('Barangay emergency roll-call');
    await this.api.fetchRollCallSummary();
    this.feedback.set('Roll-call event started.');
  }

  async closeRollCall(eventId: string): Promise<void> {
    await this.api.closeRollCall(eventId);
    await this.api.fetchRollCallSummary();
    this.feedback.set('Roll-call event closed.');
  }

  unaccountedNames(summary: RollCallSummary): string {
    return summary.unaccounted_residents.map((resident) => resident.username).join(', ');
  }

  durationLabel(metric: ResponseTimeMetric): string {
    if (metric.avg == null) return '—';
    return `${metric.avg} min avg · ${metric.median} median · n=${metric.count}`;
  }

  onIncidentFiltersChanged(): void {
    this.incidentPage.set(1);
    if (this.incidentFilterTimer) clearTimeout(this.incidentFilterTimer);
    this.incidentFilterTimer = setTimeout(() => {
      void this.loadIncidentPage();
    }, 300);
  }

  changeIncidentPage(offset: number): void {
    const nextPage = this.incidentPage() + offset;
    const lastPage = Math.max(1, Math.ceil(this.api.incidentHistoryTotal() / this.incidentPageSize));
    if (nextPage < 1 || nextPage > lastPage) return;
    this.incidentPage.set(nextPage);
    void this.loadIncidentPage();
  }

  async loadIncidentPage(): Promise<void> {
    this.error.set('');
    try {
      const list = await this.api.fetchIncidentHistory({
        status: this.filterStatus,
        incident_type: this.filterType,
        priority: this.filterPriority,
        zone_id: this.filterZone,
        search: this.searchQuery.trim(),
        page: this.incidentPage(),
        page_size: this.incidentPageSize,
        sort: 'priority',
      });
      if (!list.some((incident) => incident.id === this.selectedIncidentId())) {
        const first = list[0] || null;
        this.selectedIncidentId.set(first?.id || null);
        if (first) void this.loadCandidates(first.id);
        else this.dispatchCandidates.set([]);
      }
    } catch {
      this.error.set('Incident history could not be loaded. Please try again.');
    }
  }

  selectIncident(inc: Incident): void {
    this.selectedIncidentId.set(inc.id);
    void this.loadCandidates(inc.id);
  }

  selectAndOpen(inc: Incident): void {
    this.selectIncident(inc);
    this.tab.set('incidents');
  }

  async loadCandidates(incidentId: string): Promise<void> {
    const candidates = await this.api.fetchSuggestedResponders(incidentId);
    this.dispatchCandidates.set(candidates);
  }

  async setPriorityOverride(inc: Incident, field: 'pinned' | 'escalated'): Promise<void> {
    const nextValue = !Boolean(field === 'pinned' ? inc.pinned : inc.escalated);
    const updated = await this.api.setIncidentPriority(inc.id, { [field]: nextValue });
    await this.loadIncidentPage();
    this.feedback.set(`Incident ${inc.id} ${field} override updated.`);
  }

  async setStatus(inc: Incident, status: string): Promise<void> {
    this.error.set('');
    await this.api.updateIncidentStatus(inc.id, { status });
    await this.loadIncidentPage();
    this.feedback.set(`Incident ${inc.id} marked ${status}.`);
  }

  async rejectIncident(inc: Incident): Promise<void> {
    this.error.set('');
    if (!this.reasonInput.trim()) {
      this.error.set('Please enter a rejection reason.');
      return;
    }
    await this.api.updateIncidentStatus(inc.id, {
      status: 'REJECTED',
      rejection_reason: this.reasonInput,
    });
    await this.loadIncidentPage();
    this.reasonInput = '';
    this.feedback.set(`Incident ${inc.id} rejected.`);
  }

  async cancelIncident(inc: Incident): Promise<void> {
    this.error.set('');
    if (!this.reasonInput.trim()) {
      this.error.set('Please enter a cancellation reason.');
      return;
    }
    await this.api.updateIncidentStatus(inc.id, {
      status: 'CANCELLED',
      cancellation_reason: this.reasonInput,
    });
    await this.loadIncidentPage();
    this.reasonInput = '';
    this.feedback.set(`Incident ${inc.id} cancelled.`);
  }

  async assignUnit(incidentId: string, responderId: string): Promise<void> {
    await this.api.assignResponder(incidentId, responderId);
    await this.loadIncidentPage();
    await this.loadCandidates(incidentId);
    this.feedback.set(`Responder assigned & notified for ${incidentId}.`);
  }

  async addResponder(): Promise<void> {
    this.error.set('');
    try {
      await this.api.createResponder(this.newResp);
      this.newResp = {
        username: '',
        password: '',
        specialization: 'GENERAL',
        contact_number: '',
        assigned_area: '',
      };
      this.feedback.set('Responder unit created.');
    } catch {
      this.error.set('Failed to create responder. Check username uniqueness and password length (8+).');
    }
  }

  async deleteResponder(id: string): Promise<void> {
    await this.api.deleteResponder(id);
    this.feedback.set('Responder removed.');
  }

  async verifyId(userId: string, status: 'VERIFIED' | 'REJECTED'): Promise<void> {
    this.error.set('');
    if (status === 'REJECTED' && !this.idRejectReason.trim()) {
      this.error.set('Please enter a reason to reject this ID.');
      return;
    }
    await this.api.verifyResidentId(userId, status, this.idRejectReason);
    this.idRejectReason = '';
    const updated = this.api.residents().find((r) => r.user_id === userId) || null;
    this.selectedResident.set(updated);
    this.feedback.set(`Resident ID marked ${status}.`);
  }

  async approveRegistration(application: RegistrationApplication): Promise<void> {
    this.error.set('');
    try {
      await this.api.decideRegistration(application.id, 'VERIFIED');
      this.feedback.set(`Registration approved. ${application.username} can now sign in.`);
    } catch {
      this.error.set(`Could not approve ${application.username}'s registration.`);
    }
  }

  async rejectRegistration(applicationId: string): Promise<void> {
    this.error.set('');
    if (!this.registrationRejectReason.trim()) {
      this.error.set('Please enter a rejection reason.');
      return;
    }
    try {
      await this.api.decideRegistration(
        applicationId,
        'REJECTED',
        this.registrationRejectReason.trim(),
      );
      this.registrationRejectReason = '';
      this.feedback.set('Registration application rejected.');
    } catch {
      this.error.set('Could not reject the registration application.');
    }
  }

  async toggleResidentActive(res: UserProfile): Promise<void> {
    await this.api.setResidentActive(res.user_id, !res.is_active);
    this.feedback.set(`Resident ${res.username} ${res.is_active ? 'deactivated' : 'activated'}.`);
  }

  async createStaffAccount(): Promise<void> {
    this.error.set('');
    try {
      await this.api.createStaffAccount(this.newStaff);
      this.newStaff = {
        username: '',
        password: '',
        role: 'ADMINISTRATOR',
        email: '',
        contact_number: '',
        specialization: 'GENERAL',
        assigned_area: 'Barangay Bignay',
      };
      this.syncStaffDrafts();
      this.feedback.set('Staff account created.');
    } catch {
      this.error.set('Could not create staff account. Check that the username is unique and the password has at least 8 characters.');
    }
  }

  async updateStaffAccount(staff: StaffAccount): Promise<void> {
    this.error.set('');
    try {
      await this.api.updateStaffAccount(staff.user_id, {
        role: this.staffRoleDraft[staff.user_id] || staff.role,
        contact_number: this.staffContactDraft[staff.user_id] || staff.contact_number,
      });
      this.syncStaffDrafts();
      this.feedback.set(`Staff account ${staff.username} updated.`);
    } catch {
      this.error.set('Could not update staff account. Check active incident assignments and ensure at least one active administrator remains.');
    }
  }

  async toggleStaffAccount(staff: StaffAccount): Promise<void> {
    this.error.set('');
    try {
      await this.api.updateStaffAccount(staff.user_id, { is_active: !staff.is_active });
      this.syncStaffDrafts();
      this.feedback.set(`Staff account ${staff.username} ${staff.is_active ? 'deactivated' : 'activated'}.`);
    } catch {
      this.error.set('Could not change staff account status. The last active administrator cannot be deactivated.');
    }
  }

  private syncStaffDrafts(): void {
    this.staffRoleDraft = {};
    this.staffContactDraft = {};
    for (const staff of this.api.staffAccounts()) {
      this.staffRoleDraft[staff.user_id] = staff.role;
      this.staffContactDraft[staff.user_id] = staff.contact_number;
    }
  }

  async publishAnnouncement(): Promise<void> {
    await this.api.createAnnouncement(this.newAnn);
    this.newAnn.title = '';
    this.newAnn.message = '';
    this.feedback.set('Alert broadcast published and zone notifications delivered.');
  }

  async addZone(): Promise<void> {
    if (!this.newZone.name.trim()) return;
    await this.api.createZone(this.newZone);
    this.newZone.name = '';
    this.feedback.set('Geographic zone created.');
  }

  async addHotline(): Promise<void> {
    if (!this.newHotline.name.trim()) return;
    await this.api.createHotline(this.newHotline);
    this.newHotline = { name: '', mobile: '' };
    this.feedback.set('Emergency hotline added.');
  }

  printReport(): void {
    window.print();
  }
}
