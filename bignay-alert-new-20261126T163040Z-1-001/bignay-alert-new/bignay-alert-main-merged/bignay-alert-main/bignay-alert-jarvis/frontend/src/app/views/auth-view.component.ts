import { CommonModule } from '@angular/common';
import { Component, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ApiService } from '../core/api.service';

@Component({
  selector: 'app-auth-view',
  standalone: true,
  imports: [CommonModule, FormsModule],
  template: `
    <div class="main-viewport" style="max-width:1240px;">
      <div class="grid-split-main" style="gap:28px; align-items:stretch;">
        <!-- Public Barangay Bignay Situational Info -->
        <div style="display:flex; flex-direction:column; gap:20px;">
          <div class="surface" style="display:flex; flex-direction:column; gap:14px;">
            <div class="meta-line">
              <span>Barangay Bignay, Valenzuela City</span>
              <span aria-hidden="true">·</span>
              <span>Emergency Operations Portal</span>
            </div>
            <h1 style="font-size:clamp(1.75rem, 3vw, 2.5rem); line-height:1.15; letter-spacing:-0.025em;">
              Rapid SOS Dispatch &amp; Live Responder Coordination
            </h1>
            <p style="color:var(--text-secondary); max-width:62ch;">
              Report fire, medical, flood, road, or crime emergencies with GPS coordinates, track assigned Barangay responders in real time, and receive zone-targeted safety alerts.
            </p>
          </div>

          <!-- Public Active Announcements -->
          <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
            <div style="display:flex; justify-content:space-between; align-items:center;">
              <h2 style="font-size:16px; font-weight:700;">Active Barangay Advisories</h2>
              <span class="meta-line">{{ api.activeAnnouncements().length }} active</span>
            </div>
            @if (api.activeAnnouncements().length === 0) {
              <p style="color:var(--text-muted); font-size:13.5px;">No active public advisories.</p>
            } @else {
              <div class="divider-list">
                @for (a of api.activeAnnouncements(); track a.id) {
                  <div>
                    <div class="meta-line">
                      <span>{{ a.target_zone_name || 'All Zones' }}</span>
                      <span aria-hidden="true">·</span>
                      <span class="mono">{{ a.created_at | date:'short' }}</span>
                    </div>
                    <div style="font-weight:700; margin-top:2px;">{{ a.title }}</div>
                    <p style="color:var(--text-secondary); font-size:13.5px; margin-top:2px;">{{ a.message }}</p>
                  </div>
                }
              </div>
            }
          </div>

          <!-- Public Emergency Hotlines -->
          <div class="surface" style="display:flex; flex-direction:column; gap:12px;">
            <h2 style="font-size:16px; font-weight:700;">24/7 Emergency Hotlines</h2>
            <div class="table-wrap">
              <table class="data-table">
                <thead>
                  <tr>
                    <th>Desk / Agency</th>
                    <th>Landline</th>
                    <th>Mobile / Shortcode</th>
                  </tr>
                </thead>
                <tbody>
                  @for (h of api.hotlines(); track h.id) {
                    <tr>
                      <td>
                        <div style="font-weight:600;">{{ h.name }}</div>
                        <div style="font-size:12px; color:var(--text-muted);">{{ h.category }}</div>
                      </td>
                      <td class="mono">{{ h.phone || '—' }}</td>
                      <td class="mono"><strong>{{ h.mobile || '—' }}</strong></td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          </div>
        </div>

        <!-- Sign In / Registration Card -->
        <div class="surface" style="display:flex; flex-direction:column; gap:18px;">
          <div class="segmented" style="align-self:flex-start;">
            <button
              type="button"
              class="seg-btn"
              [class.active]="mode() === 'login'"
              (click)="mode.set('login'); error.set('')"
            >
              Sign In
            </button>
            <button
              type="button"
              class="seg-btn"
              [class.active]="mode() === 'register'"
              (click)="mode.set('register'); error.set('')"
            >
              Resident Registration
            </button>
          </div>

          @if (error()) {
            <div class="banner-error">{{ error() }}</div>
          }
          @if (registrationMessage()) {
            <div class="banner-success">{{ registrationMessage() }}</div>
          }

          @if (mode() === 'login') {
            <form (ngSubmit)="submitLogin()" class="form-grid">
              <div class="field">
                <label for="login-username">Username</label>
                <input
                  id="login-username"
                  class="input"
                  type="text"
                  [(ngModel)]="loginUsername"
                  name="loginUsername"
                  required
                  placeholder="Enter username"
                />
              </div>
              <div class="field">
                <label for="login-password">Password</label>
                <input
                  id="login-password"
                  class="input"
                  type="password"
                  [(ngModel)]="loginPassword"
                  name="loginPassword"
                  required
                  placeholder="Enter password"
                />
              </div>
              <button class="btn btn-primary" type="submit" [disabled]="loading()">
                {{ loading() ? 'Signing in...' : 'Sign In to Workspace' }}
              </button>
            </form>

            <div style="border-top:1px solid var(--border-hairline); padding-top:14px; display:flex; flex-direction:column; gap:10px;">
              <div style="font-size:12.5px; font-weight:600; color:var(--text-muted);">
                Quick Role Demo Access
              </div>
              <div style="display:flex; flex-wrap:wrap; gap:8px;">
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  (click)="quickLogin('maria_santos', 'Resident123!')"
                  [disabled]="loading()"
                >
                  Resident (maria_santos)
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  (click)="quickLogin('resp_medic', 'Responder123!')"
                  [disabled]="loading()"
                >
                  Responder (resp_medic)
                </button>
                <button
                  type="button"
                  class="btn btn-outline btn-sm"
                  (click)="quickLogin('admin', 'Admin123!')"
                  [disabled]="loading()"
                >
                  Command Center (admin)
                </button>
              </div>
            </div>
          } @else {
            <form (ngSubmit)="submitRegister()" class="form-grid">
              <div class="form-row-2">
                <div class="field">
                  <label for="reg-username">Username</label>
                  <input id="reg-username" class="input" type="text" [(ngModel)]="reg.username" name="rUser" required />
                </div>
                <div class="field">
                  <label for="reg-email">Email</label>
                  <input id="reg-email" class="input" type="email" [(ngModel)]="reg.email" name="rEmail" />
                </div>
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label for="reg-pass">Password (min 8 chars)</label>
                  <input id="reg-pass" class="input" type="password" [(ngModel)]="reg.password" name="rPass" required />
                </div>
                <div class="field">
                  <label for="reg-contact">Contact Number</label>
                  <input id="reg-contact" class="input" type="text" [(ngModel)]="reg.contact_number" name="rPhone" placeholder="09XX-XXX-XXXX" />
                </div>
              </div>
              <div class="field">
                <label for="reg-zone">Barangay Bignay Zone / Purok</label>
                <select id="reg-zone" class="select" [(ngModel)]="reg.zone_id" name="rZone">
                  @for (z of api.zones(); track z.id) {
                    <option [value]="z.id">{{ z.name }}</option>
                  }
                </select>
              </div>
              <div class="field">
                <label for="reg-addr">Street / House Address</label>
                <input id="reg-addr" class="input" type="text" [(ngModel)]="reg.address" name="rAddr" />
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label for="reg-ec-name">Emergency Contact Name</label>
                  <input id="reg-ec-name" class="input" type="text" [(ngModel)]="reg.emergency_contact_name" name="rEcName" />
                </div>
                <div class="field">
                  <label for="reg-ec-num">Emergency Contact No.</label>
                  <input id="reg-ec-num" class="input" type="text" [(ngModel)]="reg.emergency_contact_number" name="rEcNum" />
                </div>
              </div>
              <div class="form-row-2">
                <div class="field">
                  <label for="reg-id-front">Front of valid ID (required)</label>
                  <input
                    id="reg-id-front"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    required
                    (change)="onRegistrationIdSelected($event, 'front')"
                  />
                  @if (reg.id_front_data) {
                    <span class="meta-line">Front image selected</span>
                  }
                </div>
                <div class="field">
                  <label for="reg-id-back">Back of valid ID (required)</label>
                  <input
                    id="reg-id-back"
                    type="file"
                    accept="image/jpeg,image/png,image/webp"
                    required
                    (change)="onRegistrationIdSelected($event, 'back')"
                  />
                  @if (reg.id_back_data) {
                    <span class="meta-line">Back image selected</span>
                  }
                </div>
              </div>
              <label style="display:flex; align-items:flex-start; gap:8px; font-size:13px; color:var(--text-secondary);">
                <input type="checkbox" [(ngModel)]="reg.privacy_consent" name="rConsent" style="margin-top:3px;" />
                <span>I consent to Barangay Bignay processing my emergency contact, ID verification, and GPS location under the Data Privacy Act for emergency dispatch.</span>
              </label>
              <button class="btn btn-primary" type="submit" [disabled]="loading()">
                {{ loading() ? 'Creating account...' : 'Register Resident Account' }}
              </button>
            </form>
          }
        </div>
      </div>
    </div>
  `,
})
export class AuthViewComponent {
  readonly api = inject(ApiService);
  readonly mode = signal<'login' | 'register'>('login');
  readonly loading = signal(false);
  readonly error = signal('');
  readonly registrationMessage = signal('');

  loginUsername = '';
  loginPassword = '';

  reg = {
    username: '',
    email: '',
    password: '',
    contact_number: '',
    address: '',
    zone_id: 'zone-1',
    emergency_contact_name: '',
    emergency_contact_number: '',
    privacy_consent: true,
    id_front_data: '',
    id_back_data: '',
  };

  async submitLogin(): Promise<void> {
    this.error.set('');
    this.loading.set(true);
    try {
      await this.api.login(this.loginUsername, this.loginPassword);
    } catch (err: unknown) {
      const e = err as { error?: { error?: string } };
      this.error.set(e?.error?.error || 'Login failed. Check your credentials.');
    } finally {
      this.loading.set(false);
    }
  }

  async quickLogin(username: string, password: string): Promise<void> {
    this.loginUsername = username;
    this.loginPassword = password;
    await this.submitLogin();
  }

  async submitRegister(): Promise<void> {
    this.error.set('');
    this.registrationMessage.set('');
    if (!this.reg.id_front_data || !this.reg.id_back_data) {
      this.error.set('Upload both sides of a valid ID before submitting your registration.');
      return;
    }
    this.loading.set(true);
    try {
      const application = await this.api.register(this.reg);
      this.registrationMessage.set(application.message);
      this.mode.set('login');
    } catch (err: unknown) {
      const e = err as { error?: Record<string, string[] | string> };
      const firstErr = e?.error
        ? Object.values(e.error).flat().join(' ')
        : 'Registration failed. Please check all fields.';
      this.error.set(firstErr);
    } finally {
      this.loading.set(false);
    }
  }

  onRegistrationIdSelected(ev: Event, side: 'front' | 'back'): void {
    const input = ev.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;

    if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type) || file.size > 3 * 1024 * 1024) {
      input.value = '';
      if (side === 'front') this.reg.id_front_data = '';
      else this.reg.id_back_data = '';
      this.error.set('Choose a JPG, PNG, or WebP ID image no larger than 3 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      const data = String(reader.result || '');
      if (side === 'front') this.reg.id_front_data = data;
      else this.reg.id_back_data = data;
      this.error.set('');
    };
    reader.onerror = () => {
      if (side === 'front') this.reg.id_front_data = '';
      else this.reg.id_back_data = '';
      this.error.set('The selected ID image could not be read. Please choose it again.');
    };
    reader.readAsDataURL(file);
  }
}
