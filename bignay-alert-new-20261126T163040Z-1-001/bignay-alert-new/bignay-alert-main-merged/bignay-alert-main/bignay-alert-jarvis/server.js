import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import express from 'express';
import { WebSocketServer } from 'ws';
import {
  ANNOUNCEMENT_AUDIENCES,
  INCIDENT_PRIORITIES,
  INCIDENT_STATUSES,
  INCIDENT_TYPES,
  RESPONDER_AVAILABILITIES,
  RESPONDER_SPECIALIZATIONS,
  ROLES,
  SPECIALIZATION_BY_INCIDENT,
  calculateDistanceKm,
  calculateEtaMinutes,
  createSeededStore,
  newId,
  nowIso,
} from './server/data.js';
import { MongoStorePersistence } from './server/persistence.js';
const require = createRequire(import.meta.url);
const webpush = require('web-push');
import {
  calculatePriorityScore,
  calculateResponseDurations,
  haversineDistanceKm,
  isSameDuplicateIncident,
  obfuscateResidentLocation,
  pointInPolygon,
  rankResponders,
} from './server/logic.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

for (const envPath of [
  path.resolve(__dirname, '.env'),
  path.resolve(__dirname, '..', '.env'),
  path.resolve(__dirname, '..', '..', '..', '..', '.env'),
]) {
  if (fs.existsSync(envPath)) process.loadEnvFile(envPath);
}

if (process.env.VAPID_PUBLIC_KEY && process.env.VAPID_PRIVATE_KEY) {
  webpush.setVapidDetails(
    process.env.VAPID_SUBJECT || 'mailto:admin@bignay-alert.local',
    process.env.VAPID_PUBLIC_KEY,
    process.env.VAPID_PRIVATE_KEY,
  );
}

const PORT = Number(process.env.PORT || 3000);
const HOST = '0.0.0.0';
const DIST_DIR = path.join(__dirname, 'frontend', 'dist', 'frontend', 'browser');

let store = createSeededStore();
const persistence = new MongoStorePersistence(
  process.env.MONGODB_URI,
  process.env.MONGODB_DATABASE || 'bignay_alert',
  process.env.MONGODB_STATE_COLLECTION || 'jarvis_state',
);

function parseCookies(cookieHeader) {
  const result = {};
  if (!cookieHeader) return result;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    if (key) result[key] = decodeURIComponent(val);
  }
  return result;
}

function logActivity({ user, action, description, related_record_id = '' }) {
  if (!action || !String(action).trim()) {
    throw new Error('action must not be empty');
  }
  if (!description || !String(description).trim()) {
    throw new Error('description must not be empty');
  }
  const entry = {
    id: newId(),
    user: user ? user.username : null,
    user_id: user ? user.id : null,
    action: String(action).trim(),
    description: String(description),
    related_record_id: related_record_id == null ? '' : String(related_record_id),
    timestamp: nowIso(),
  };
  store.activityLogs.unshift(entry);
  broadcastEvent('activity:new', entry, (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser);
  return entry;
}

function createNotification({
  recipient,
  type,
  title,
  message,
  related_incident_id = '',
  zone_id = '',
}) {
  if (!recipient) return null;
  const note = {
    id: newId(),
    recipient_id: recipient.id,
    recipient_username: recipient.username,
    type,
    title,
    message,
    related_incident_id: related_incident_id || '',
    zone_id: zone_id || '',
    is_read: false,
    created_at: nowIso(),
  };
  store.notifications.unshift(note);
  broadcastEvent('notification:new', note, (client) => client.userId === recipient.id);
  return note;
}

function notifyAdministrators({ type, title, message, related_incident_id = '', zone_id = '' }) {
  for (const user of store.users.values()) {
    const prof = store.userProfiles.get(user.id);
    if (user.is_active && (user.is_superuser || prof?.role === ROLES.ADMINISTRATOR)) {
      createNotification({
        recipient: user,
        type,
        title,
        message,
        related_incident_id,
        zone_id,
      });
    }
  }

  async function sendWebPushToUser(userId, payload) {
    if (!process.env.VAPID_PUBLIC_KEY || !process.env.VAPID_PRIVATE_KEY) return;
    for (const subscription of store.pushSubscriptions.values()) {
      if (subscription.user_id !== userId) continue;
      try {
        await webpush.sendNotification(subscription.subscription, JSON.stringify(payload));
      } catch (error) {
        if (error?.statusCode === 410 || error?.statusCode === 404) {
          store.pushSubscriptions.delete(subscription.id);
        }
      }
    }
  }

  function sendSmsFallback({ phone, message }) {
    if (String(process.env.SMS_FALLBACK_ENABLED || '').toLowerCase() !== 'true') return false;
    if (!process.env.SMS_PROVIDER_WEBHOOK) return false;
    void fetch(process.env.SMS_PROVIDER_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ phone, message }),
    }).catch(() => {
      // SMS is explicitly best-effort and must not block incident dispatch.
    });
    return true;
  }
}

function deliverAnnouncement(item, excludedUserId = '') {
  if (!item.is_active) return;
  for (const user of store.users.values()) {
    if (!user.is_active || user.id === excludedUserId) continue;
    const profile = store.userProfiles.get(user.id);
    if (!profile || !profile.notification_permission) continue;
    const roleMatches =
      item.target_audience === 'ALL' ||
      (item.target_audience === 'RESIDENTS' && profile.role === ROLES.RESIDENT) ||
      (item.target_audience === 'RESPONDERS' && profile.role === ROLES.RESPONDER);
    const zoneMatches = !item.target_zone_id || profile.zone_id === item.target_zone_id;
    if (roleMatches && zoneMatches) {
      createNotification({
        recipient: user,
        type: 'ZONE_ALERT',
        title: item.target_zone_id ? `Zone Alert: ${item.title}` : item.title,
        message: item.message,
        zone_id: item.target_zone_id,
      });
    }
  }
  broadcastEvent(
    'announcement:new',
    item,
    (client) => {
      if (!client.userId) return false;
      if (client.role === ROLES.ADMINISTRATOR || client.isSuperuser) return true;
      const roleMatches =
        item.target_audience === 'ALL' ||
        (item.target_audience === 'RESIDENTS' && client.role === ROLES.RESIDENT) ||
        (item.target_audience === 'RESPONDERS' && client.role === ROLES.RESPONDER);
      return roleMatches && (!item.target_zone_id || client.zoneId === item.target_zone_id);
    },
  );
}

const app = express();
app.use(express.json({ limit: '10mb' }));
app.use(express.urlencoded({ extended: true, limit: '10mb' }));
app.use((req, res, next) => {
  if (!req.path.startsWith('/api/') || ['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    return next();
  }
  res.once('finish', () => {
    void persistence.scheduleSave(store);
  });
  next();
});

const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });
const wsClients = new Set();

wss.on('connection', (ws, req) => {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies.sessionid;
  const userId = sid ? store.sessions.get(sid) : null;
  const user = userId ? store.users.get(userId) : null;
  if (!user) {
    ws.close(4001, 'Authentication required');
    return;
  }
  const profile = user ? store.userProfiles.get(user.id) : null;

  const clientMeta = {
    ws,
    userId: user ? user.id : null,
    role: profile ? profile.role : null,
    isSuperuser: Boolean(user?.is_superuser),
    zoneId: profile ? profile.zone_id : null,
  };
  wsClients.add(clientMeta);

  ws.send(
    JSON.stringify({
      type: 'connected',
      authenticated: Boolean(user),
      role: clientMeta.role,
    }),
  );

  ws.on('close', () => {
    wsClients.delete(clientMeta);
  });
  ws.on('error', () => {
    wsClients.delete(clientMeta);
  });
  ws.on('message', (raw) => {
    if (clientMeta.role !== ROLES.RESPONDER) return;
    try {
      const message = JSON.parse(String(raw));
      if (message.type !== 'responder:location') return;
      const latitude = Number(message.payload?.latitude);
      const longitude = Number(message.payload?.longitude);
      const accuracy = Number(message.payload?.accuracy);
      if (
        !Number.isFinite(latitude) ||
        !Number.isFinite(longitude) ||
        latitude < -90 ||
        latitude > 90 ||
        longitude < -180 ||
        longitude > 180
      ) return;
      const profile = Array.from(store.responders.values()).find(
        (responder) => responder.user === clientMeta.userId,
      );
      if (!profile) return;
      updateResponderLocation(profile, latitude, longitude, accuracy);
    } catch {
      // Ignore malformed WebSocket frames.
    }
  });
});

function broadcastEvent(type, payload, predicate = () => false) {
  const msg = JSON.stringify({ type, payload });
  for (const client of wsClients) {
    if (client.ws.readyState === 1 && predicate(client)) {
      client.ws.send(msg);
    }
  }
}

function appendIncidentTimeline(incident, status, actor, note, timestamp = nowIso()) {
  const normalizedStatus = String(status).toUpperCase();
  if (incident.timeline?.some((entry) => entry.status === normalizedStatus && entry.timestamp === timestamp)) return;
  incident.timeline.push({
    status: normalizedStatus,
    actor,
    note,
    timestamp,
  });
  incident.updated_at = timestamp;
}

function detectZoneId(latitude, longitude, fallbackZoneId = 'zone-1') {
  const lat = Number(latitude);
  const lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng)) return fallbackZoneId;
  for (const zone of store.zones.values()) {
    const ring = zone.geometry?.coordinates?.[0];
    if (ring && pointInPolygon(lat, lng, ring.map(([lngValue, latValue]) => [latValue, lngValue]))) {
      return zone.id;
    }
  }
  for (const zone of store.zones.values()) {
    const distanceKm = haversineDistanceKm(lat, lng, zone.center_lat, zone.center_lng);
    if (distanceKm != null && distanceKm * 1000 <= zone.radius_meters) return zone.id;
  }
  return 'unassigned';
}

function updateResponderLocation(profile, latitude, longitude, accuracy = null) {
  profile.latitude = latitude;
  profile.longitude = longitude;
  profile.location_accuracy_m = Number.isFinite(accuracy) ? accuracy : null;
  profile.location_updated_at = nowIso();
  profile.updated_at = profile.location_updated_at;

  for (const incident of store.incidents.values()) {
    if (incident.assigned_responder_id !== profile.id) continue;
    if (['COMPLETED', 'CANCELLED', 'REJECTED'].includes(incident.status)) continue;

    const dist = haversineDistanceKm(latitude, longitude, incident.latitude, incident.longitude);
    incident.distance_km = dist == null ? null : Math.round(dist * 100) / 100;
    incident.eta_minutes = dist == null ? null : Math.max(2, Math.round(dist / 0.4 + 1));

    if (dist != null && dist * 1000 <= Number(process.env.GEOFENCE_RADIUS_METERS || 50)) {
      if (accuracy == null || !Number.isFinite(accuracy) || accuracy <= Number(process.env.GPS_ACCURACY_METERS || 25)) {
        const key = `${profile.id}:${incident.id}`;
        if (!store.arrivalEvents.has(key)) {
          store.arrivalEvents.set(key, { started_at: nowIso(), prompted: false });
        }
        const dwell = store.arrivalEvents.get(key);
        const dwellSeconds = (Date.now() - new Date(dwell.started_at).getTime()) / 1000;
        const dwellRequired = Number(process.env.ARRIVAL_DWELL_SECONDS || 12);
        if (dwellSeconds >= dwellRequired && !dwell.prompted) {
          dwell.prompted = true;
          if (String(process.env.AUTO_LOG_ARRIVED || '').toLowerCase() === 'true') {
            incident.status = 'ARRIVED';
            appendIncidentTimeline(
              incident,
              'ARRIVED',
              profile.username,
              'Automatically confirmed by geofenced responder location.',
            );
            logActivity({
              user: store.users.get(profile.user),
              action: 'INCIDENT_STATUS_UPDATED',
              description: `Incident ${incident.id} auto-marked ARRIVED by ${profile.username}.`,
              related_record_id: incident.id,
            });
            broadcastEvent(
              'incident:updated',
              sanitizeIncident(incident),
              (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser || client.userId === incident.reporter_id || client.userId === profile.user,
            );
          } else {
            broadcastEvent(
              'arrival:prompt',
              {
                incident_id: incident.id,
                responder_id: profile.id,
                distance_meters: Math.round(dist * 1000),
                accuracy_meters: accuracy,
              },
              (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser || client.userId === profile.user,
            );
          }
        }
      }
    } else {
      store.arrivalEvents.delete(`${profile.id}:${incident.id}`);
    }

    broadcastEvent(
      'incident:updated',
      sanitizeIncident(incident),
      (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser || client.userId === incident.reporter_id || client.userId === profile.user,
    );
  }

  broadcastEvent(
    'responder:location',
    profile,
    (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser || client.userId === profile.user,
  );
}

// CORS headers
app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Credentials', 'true');
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, X-CSRFToken, Authorization');
  }
  if (req.method === 'OPTIONS') {
    return res.sendStatus(204);
  }
  next();
});

// Session hydration
app.use((req, _res, next) => {
  const cookies = parseCookies(req.headers.cookie);
  const sid = cookies.sessionid;
  if (sid && store.sessions.has(sid)) {
    const userId = store.sessions.get(sid);
    const user = store.users.get(userId);
    if (user && user.is_active) {
      req.user = user;
      req.userProfile = store.userProfiles.get(userId) || null;
      req.sessionId = sid;
    }
  }
  next();
});

function requireAuth(req, res, next) {
  if (!req.user) {
    return res.status(401).json({ detail: 'Authentication credentials were not provided.' });
  }
  next();
}

function hasRole(req, role) {
  if (!req.user) return false;
  if (req.user.is_superuser) return true;
  return req.userProfile?.role === role;
}

function requireRoles(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ detail: 'Authentication credentials were not provided.' });
    }
    if (req.user.is_superuser || allowedRoles.some((r) => hasRole(req, r))) {
      return next();
    }
    return res.status(403).json({ detail: 'You do not have permission to perform this action.' });
  };
}

function canAccessIncident(req, incident) {
  if (!req.user || !incident) return false;
  if (hasRole(req, ROLES.ADMINISTRATOR)) return true;
  if (incident.reporter_id === req.user.id) return true;
  const responderProf = Array.from(store.responders.values()).find(
    (responder) => responder.user === req.user.id,
  );
  return Boolean(responderProf && incident.assigned_responder_id === responderProf.id);
}

function sanitizeResponderForViewer(responder, req) {
  if (hasRole(req, ROLES.ADMINISTRATOR)) return responder;

  const isSelf = responder.user === req.user?.id;
  let isAssignedResponder = false;
  if (req.userProfile?.role === ROLES.RESPONDER) {
    for (const incident of store.incidents.values()) {
      if (incident.assigned_responder_id === responder.id) {
        const requesterResponder = Array.from(store.responders.values()).find(
          (item) => item.user === req.user.id,
        );
        if (requesterResponder?.id === responder.id) isAssignedResponder = true;
        if (incident.reporter_id === req.user.id) isAssignedResponder = true;
      }
    }
  }

  if (isSelf || isAssignedResponder) return responder;
  return {
    id: responder.id,
    user: responder.user,
    username: responder.username,
    specialization: responder.specialization,
    availability: responder.availability,
    assigned_area: responder.assigned_area,
  };
}

function formatProfile(user, profile) {
  return {
    id: profile.id,
    user_id: user.id,
    username: user.username,
    email: user.email,
    is_active: user.is_active,
    role: profile.role,
    contact_number: profile.contact_number,
    address: profile.address,
    zone_id: profile.zone_id,
    zone_name: profile.zone_name,
    emergency_contact_name: profile.emergency_contact_name,
    emergency_contact_number: profile.emergency_contact_number,
    id_verification_status: profile.id_verification_status,
    id_front_data: profile.id_front_data,
    id_back_data: profile.id_back_data,
    id_rejection_reason: profile.id_rejection_reason,
    privacy_consent: profile.privacy_consent,
    privacy_consent_at: profile.privacy_consent_at,
    data_retention_acknowledged: profile.data_retention_acknowledged,
    location_permission: profile.location_permission,
    notification_permission: profile.notification_permission,
    last_safety_status: profile.last_safety_status,
    last_safety_at: profile.last_safety_at,
    created_at: profile.created_at,
    updated_at: profile.updated_at,
  };
}

function sanitizeIncident(incident) {
  const { reporter_id, assigned_responder_user_id, ...rest } = incident;
  return {
    ...rest,
    reporter_id,
    assigned_responder_user_id,
  };
}

// --- CSRF ---
app.get('/api/csrf/', (_req, res) => {
  const token = crypto.randomBytes(16).toString('hex');
  res.cookie('csrftoken', token, { httpOnly: false, sameSite: 'lax', path: '/' });
  return res.json({ message: 'CSRF cookie set successfully.' });
});

// --- Users & Auth ---
app.post('/api/users/register/', async (req, res) => {
  const {
    username,
    email = '',
    password,
    contact_number = '',
    address = '',
    zone_id = 'zone-1',
    emergency_contact_name = '',
    emergency_contact_number = '',
    privacy_consent = true,
    id_front_data = '',
    id_back_data = '',
  } = req.body || {};

  const errors = {};
  const cleanUsername = String(username || '').trim();
  if (!cleanUsername) {
    errors.username = ['This field is required.'];
  } else if (
    store.usersByUsername.has(cleanUsername) ||
    Array.from(store.pendingRegistrations.values()).some(
      (application) => application.username === cleanUsername,
    )
  ) {
    errors.username = ['A user with that username already exists.'];
  }
  if (!password || String(password).length < 8) {
    errors.password = ['Ensure this field has at least 8 characters.'];
  }
  if (!privacy_consent) {
    errors.privacy_consent = ['Privacy consent is required to register.'];
  }
  const isValidIdImage = (image) => {
    if (typeof image !== 'string') return false;
    const match = /^data:image\/(?:jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/i.exec(image);
    if (!match) return false;
    const decodedBytes = Math.floor((match[1].length * 3) / 4) - (match[1].endsWith('==') ? 2 : match[1].endsWith('=') ? 1 : 0);
    return decodedBytes > 0 && decodedBytes <= 3 * 1024 * 1024;
  };
  if (!isValidIdImage(id_front_data)) {
    errors.id_front_data = ['A valid JPG, PNG, or WebP front ID image up to 3 MB is required.'];
  }
  if (!isValidIdImage(id_back_data)) {
    errors.id_back_data = ['A valid JPG, PNG, or WebP back ID image up to 3 MB is required.'];
  }
  if (Object.keys(errors).length > 0) {
    return res.status(400).json(errors);
  }

  const passwordHash = await bcrypt.hash(String(password), 8);
  const ts = nowIso();
  const zone = store.zones.get(zone_id) || store.zones.get('zone-1');
  const id = newId();
  const application = {
    id,
    username: cleanUsername,
    email: String(email || '').trim(),
    passwordHash,
    contact_number: String(contact_number || ''),
    address: String(address || ''),
    zone_id: zone ? zone.id : 'zone-1',
    zone_name: zone ? zone.name : 'Purok 1 — Bignay Proper / Barangay Hall',
    emergency_contact_name: String(emergency_contact_name || ''),
    emergency_contact_number: String(emergency_contact_number || ''),
    id_front_data,
    id_back_data,
    privacy_consent: true,
    created_at: ts,
    updated_at: ts,
    status: 'PENDING',
  };

  store.pendingRegistrations.set(id, application);

  logActivity({
    user: null,
    action: 'USER_REGISTERED',
    description: `Resident registration application ${id} submitted for ${application.zone_name}.`,
    related_record_id: id,
  });
  notifyAdministrators({
    type: 'ID_VERIFICATION',
    title: 'Resident Registration Waiting for Review',
    message: `${application.username} submitted a registration and ID documents.`,
    zone_id: application.zone_id,
  });

  return res.status(202).json({
    id,
    status: application.status,
    message: 'Your registration and ID documents were submitted for staff review. You can sign in after approval.',
  });
});

app.post('/api/users/login/', async (req, res) => {
  const { username, password } = req.body || {};
  if (!username || !password) {
    return res.status(400).json({ error: 'Username and password are required.' });
  }

  const userId = store.usersByUsername.get(String(username).trim());
  const user = userId ? store.users.get(userId) : null;
  if (!user || !(await bcrypt.compare(String(password), user.passwordHash))) {
    const application = Array.from(store.pendingRegistrations.values()).find(
      (item) => item.username === String(username).trim(),
    );
    if (application && (await bcrypt.compare(String(password), application.passwordHash))) {
      return res.status(403).json({
        error: 'Your registration is awaiting staff approval of your ID documents. Please try again after approval.',
      });
    }
    return res.status(401).json({ error: 'Invalid username or password.' });
  }
  if (!user.is_active) {
    return res.status(403).json({ error: 'This account has been deactivated by an administrator.' });
  }

  const sid = crypto.randomBytes(24).toString('hex');
  store.sessions.set(sid, user.id);
  res.cookie('sessionid', sid, { httpOnly: true, sameSite: 'lax', path: '/' });

  const profile = store.userProfiles.get(user.id) || null;
  logActivity({
    user,
    action: 'USER_LOGIN',
    description: `User ${user.username} logged in.`,
    related_record_id: user.id,
  });

  return res.status(200).json({
    message: 'Successfully logged in.',
    id: user.id,
    username: user.username,
    email: user.email,
    role: profile ? profile.role : null,
    zone_id: profile ? profile.zone_id : null,
    id_verification_status: profile ? profile.id_verification_status : null,
  });
});

app.get('/api/users/profile/', requireAuth, (req, res) => {
  const profile = store.userProfiles.get(req.user.id);
  if (!profile) return res.status(404).json({ detail: 'UserProfile not found.' });
  return res.json(formatProfile(req.user, profile));
});

function handleProfileUpdate(req, res) {
  const profile = store.userProfiles.get(req.user.id);
  if (!profile) return res.status(404).json({ detail: 'UserProfile not found.' });

  const {
    contact_number,
    address,
    zone_id,
    emergency_contact_name,
    emergency_contact_number,
    privacy_consent,
    data_retention_acknowledged,
    location_permission,
    notification_permission,
  } = req.body || {};

  if (contact_number !== undefined) profile.contact_number = String(contact_number);
  if (address !== undefined) profile.address = String(address);
  if (zone_id !== undefined && store.zones.has(zone_id)) {
    profile.zone_id = zone_id;
    profile.zone_name = store.zones.get(zone_id).name;
  }
  if (emergency_contact_name !== undefined) profile.emergency_contact_name = String(emergency_contact_name);
  if (emergency_contact_number !== undefined) profile.emergency_contact_number = String(emergency_contact_number);
  if (privacy_consent !== undefined) {
    profile.privacy_consent = Boolean(privacy_consent);
    profile.privacy_consent_at = profile.privacy_consent ? nowIso() : null;
  }
  if (data_retention_acknowledged !== undefined) {
    profile.data_retention_acknowledged = Boolean(data_retention_acknowledged);
  }
  if (location_permission !== undefined) profile.location_permission = Boolean(location_permission);
  if (notification_permission !== undefined) profile.notification_permission = Boolean(notification_permission);
  profile.updated_at = nowIso();

  logActivity({
    user: req.user,
    action: 'USER_PROFILE_UPDATED',
    description: `User ${req.user.username} updated their profile and preferences.`,
    related_record_id: profile.id,
  });

  return res.json(formatProfile(req.user, profile));
}

app.patch('/api/users/profile/', requireAuth, handleProfileUpdate);
app.put('/api/users/profile/', requireAuth, handleProfileUpdate);

app.post('/api/users/profile/id-upload/', requireAuth, (req, res) => {
  const profile = store.userProfiles.get(req.user.id);
  if (!profile) return res.status(404).json({ detail: 'UserProfile not found.' });

  const { id_front_data, id_back_data } = req.body || {};
  if (!id_front_data || !id_back_data) {
    return res.status(400).json({ error: 'Both front and back ID images are required.' });
  }

  profile.id_front_data = String(id_front_data);
  profile.id_back_data = String(id_back_data);
  profile.id_verification_status = 'PENDING';
  profile.id_rejection_reason = '';
  profile.updated_at = nowIso();

  logActivity({
    user: req.user,
    action: 'RESIDENT_ID_UPLOADED',
    description: `User ${req.user.username} uploaded Front & Back ID for verification.`,
    related_record_id: profile.id,
  });

  notifyAdministrators({
    type: 'ID_VERIFICATION',
    title: 'Resident ID Verification Pending',
    message: `${req.user.username} submitted Front & Back ID documents for approval.`,
    zone_id: profile.zone_id,
  });

  return res.json(formatProfile(req.user, profile));
});

app.post('/api/users/check-in/', requireAuth, (req, res) => {
  const profile = store.userProfiles.get(req.user.id);
  const { status = 'SAFE', note = '', latitude = null, longitude = null, event_id = '' } = req.body || {};
  const valid = ['SAFE', 'NEEDS_ASSISTANCE'].includes(status) ? status : 'SAFE';
  const detectedZoneId =
    latitude != null && longitude != null
      ? detectZoneId(latitude, longitude, profile?.zone_id || 'zone-1')
      : profile?.zone_id || 'zone-1';
  const zone = store.zones.get(detectedZoneId) || store.zones.get(profile?.zone_id || 'zone-1');
  const entry = {
    id: newId(),
    user_id: req.user.id,
    username: req.user.username,
    zone_id: req.body?.zone_id && store.zones.has(req.body.zone_id)
      ? req.body.zone_id
      : detectedZoneId,
    zone_name: req.body?.zone_id && store.zones.has(req.body.zone_id)
      ? store.zones.get(req.body.zone_id).name
      : zone?.name || profile?.zone_name || 'Purok 1',
    rollcall_event_id: String(event_id || ''),
    status: valid,
    note: String(note || (valid === 'SAFE' ? 'Marked safe via emergency check-in.' : 'Needs assistance.')),
    latitude,
    longitude,
    created_at: nowIso(),
  };
  store.safetyCheckIns.unshift(entry);
  if (profile) {
    profile.last_safety_status = valid;
    profile.last_safety_at = entry.created_at;
    profile.updated_at = entry.created_at;
  }

  logActivity({
    user: req.user,
    action: 'SAFETY_CHECK_IN',
    description: `${req.user.username} checked in as ${valid} in ${entry.zone_name}.`,
    related_record_id: entry.id,
  });

  if (valid === 'NEEDS_ASSISTANCE') {
    notifyAdministrators({
      type: 'ZONE_ALERT',
      title: `Resident Check-In: Assistance Needed (${req.user.username})`,
      message: entry.note,
      zone_id: entry.zone_id,
    });
    for (const user of store.users.values()) {
      const prof = store.userProfiles.get(user.id);
      if (prof?.role === ROLES.ADMINISTRATOR) {
        void sendWebPushToUser(user.id, {
          title: 'Resident needs assistance',
          body: `${req.user.username} in ${entry.zone_name}`,
          url: '/?tab=dashboard',
        });
      }
    }
  }

  broadcastEvent(
    'checkin:new',
    entry,
    (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser,
  );
  return res.status(201).json(entry);
});

app.get('/api/users/check-ins/', requireAuth, (req, res) => {
  if (hasRole(req, ROLES.ADMINISTRATOR)) {
    return res.json(store.safetyCheckIns);
  }
  return res.json(store.safetyCheckIns.filter((c) => c.user_id === req.user.id));
});

app.post('/api/rollcall/events/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const zoneId = String(req.body?.zone_id || '');
  if (zoneId && !store.zones.has(zoneId)) {
    return res.status(400).json({ zone_id: ['Valid zone_id is required.'] });
  }
  const event = {
    id: newId(),
    zone_id: zoneId || null,
    zone_name: zoneId ? store.zones.get(zoneId).name : 'All Zones',
    title: String(req.body?.title || 'Emergency roll-call').slice(0, 120),
    status: 'OPEN',
    started_at: nowIso(),
    closed_at: null,
    started_by: req.user.username,
  };
  store.rollCallEvents.set(event.id, event);
  logActivity({
    user: req.user,
    action: 'ROLLCALL_STARTED',
    description: `Started roll-call ${event.id} for ${event.zone_name}.`,
    related_record_id: event.id,
  });
  broadcastEvent('rollcall:started', event, (client) =>
    client.role === ROLES.ADMINISTRATOR || client.isSuperuser || (zoneId ? client.zoneId === zoneId : true),
  );
  return res.status(201).json(event);
});

app.post('/api/rollcall/events/:pk/close/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const event = store.rollCallEvents.get(req.params.pk);
  if (!event) return res.status(404).json({ detail: 'Roll-call event not found.' });
  event.status = 'CLOSED';
  event.closed_at = nowIso();
  logActivity({
    user: req.user,
    action: 'ROLLCALL_CLOSED',
    description: `Closed roll-call ${event.id}.`,
    related_record_id: event.id,
  });
  broadcastEvent('rollcall:closed', event, (client) =>
    client.role === ROLES.ADMINISTRATOR || client.isSuperuser,
  );
  return res.json(event);
});

app.get('/api/rollcall/summary/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const zoneFilter = req.query.zone ? String(req.query.zone) : '';
  const events = Array.from(store.rollCallEvents.values()).filter((event) =>
    event.status === 'OPEN' && (!zoneFilter || !event.zone_id || event.zone_id === zoneFilter),
  );
  const eventIds = new Set(events.map((event) => event.id));
  const zoneIds = zoneFilter ? [zoneFilter] : Array.from(store.zones.keys());
  const summaries = zoneIds.map((zoneId) => {
    const zone = store.zones.get(zoneId);
    const residents = Array.from(store.userProfiles.values()).filter((profile) =>
      profile.role === ROLES.RESIDENT &&
      profile.is_active !== false &&
      profile.id_verification_status === 'VERIFIED' &&
      profile.zone_id === zoneId,
    );
    const latestByUser = new Map();
    for (const checkIn of store.safetyCheckIns) {
      if (!eventIds.has(checkIn.rollcall_event_id)) continue;
      if (checkIn.zone_id !== zoneId) continue;
      if (!latestByUser.has(checkIn.user_id) || latestByUser.get(checkIn.user_id).created_at < checkIn.created_at) {
        latestByUser.set(checkIn.user_id, checkIn);
      }
    }
    const checkIns = Array.from(latestByUser.values());
    const safeCount = checkIns.filter((item) => item.status === 'SAFE').length;
    const needsCount = checkIns.filter((item) => item.status === 'NEEDS_ASSISTANCE').length;
    const unaccounted = residents
      .filter((profile) => !latestByUser.has(profile.user_id))
      .map((profile) => ({
        user_id: profile.user_id,
        username: store.users.get(profile.user_id)?.username || '',
        zone_id: profile.zone_id,
      }));
    const accounted = safeCount + needsCount;
    return {
      zone_id: zoneId,
      zone_name: zone?.name || '',
      event_ids: events.filter((event) => !event.zone_id || event.zone_id === zoneId).map((event) => event.id),
      total_verified_residents: residents.length,
      safe: safeCount,
      needs_assistance: needsCount,
      unaccounted: unaccounted.length,
      accounted,
      accounted_percentage: residents.length ? Math.round((accounted / residents.length) * 100) : 0,
      unaccounted_residents: unaccounted,
    };
  });
  return res.json(summaries);
});

// Admin Resident Management & ID Verification
app.get('/api/users/residents/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  const list = [];
  for (const user of store.users.values()) {
    const prof = store.userProfiles.get(user.id);
    if (prof && prof.role === ROLES.RESIDENT) {
      list.push(formatProfile(user, prof));
    }
  }
  return res.json(list);
});

app.get('/api/users/staff/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  const staff = [];
  for (const user of store.users.values()) {
    const profile = store.userProfiles.get(user.id);
    if (!profile || ![ROLES.ADMINISTRATOR, ROLES.RESPONDER].includes(profile.role)) continue;
    const responder = Array.from(store.responders.values()).find((item) => item.user === user.id);
    staff.push({
      user_id: user.id,
      username: user.username,
      email: user.email,
      role: profile.role,
      is_active: user.is_active,
      contact_number: profile.contact_number,
      specialization: responder?.specialization || '',
      availability: responder?.availability || '',
    });
  }
  return res.json(staff);
});

app.post('/api/users/staff/', requireRoles(ROLES.ADMINISTRATOR), async (req, res) => {
  const {
    username,
    password,
    role,
    email = '',
    contact_number = '',
    specialization = 'GENERAL',
    assigned_area = 'Barangay Bignay',
  } = req.body || {};
  const cleanUsername = String(username || '').trim();
  const errors = {};
  if (!cleanUsername) errors.username = ['This field is required.'];
  else if (store.usersByUsername.has(cleanUsername)) {
    errors.username = ['A user with that username already exists.'];
  }
  if (!password || String(password).length < 8) {
    errors.password = ['Password must be at least 8 characters.'];
  }
  if (![ROLES.ADMINISTRATOR, ROLES.RESPONDER].includes(role)) {
    errors.role = ['Staff role must be ADMINISTRATOR or RESPONDER.'];
  }
  if (!String(contact_number).trim()) errors.contact_number = ['Contact number is required.'];
  if (role === ROLES.RESPONDER && !RESPONDER_SPECIALIZATIONS.includes(specialization)) {
    errors.specialization = [`Must be one of: ${RESPONDER_SPECIALIZATIONS.join(', ')}`];
  }
  if (Object.keys(errors).length > 0) return res.status(400).json(errors);

  const userId = newId();
  const timestamp = nowIso();
  const user = {
    id: userId,
    username: cleanUsername,
    email: String(email || '').trim(),
    passwordHash: await bcrypt.hash(String(password), 8),
    is_active: true,
    is_superuser: false,
    created_at: timestamp,
  };
  const profile = {
    id: `prof-${userId}`,
    user_id: userId,
    role,
    contact_number: String(contact_number).trim(),
    address: String(assigned_area || 'Barangay Bignay'),
    zone_id: 'zone-1',
    zone_name: store.zones.get('zone-1').name,
    emergency_contact_name: '',
    emergency_contact_number: '',
    id_verification_status: 'VERIFIED',
    id_front_data: '',
    id_back_data: '',
    id_rejection_reason: '',
    privacy_consent: true,
    privacy_consent_at: timestamp,
    data_retention_acknowledged: true,
    location_permission: true,
    notification_permission: true,
    last_safety_status: 'SAFE',
    last_safety_at: timestamp,
    created_at: timestamp,
    updated_at: timestamp,
  };
  store.users.set(userId, user);
  store.usersByUsername.set(cleanUsername, userId);
  store.userProfiles.set(userId, profile);

  if (role === ROLES.RESPONDER) {
    const responder = {
      id: newId(),
      user: userId,
      username: cleanUsername,
      specialization,
      contact_number: profile.contact_number,
      availability: 'AVAILABLE',
      assigned_area: String(assigned_area || 'Barangay Bignay'),
      latitude: 14.7462,
      longitude: 121.0045,
      location_updated_at: timestamp,
      created_at: timestamp,
      updated_at: timestamp,
    };
    store.responders.set(responder.id, responder);
    broadcastEvent('responder:updated', responder, (client) => client.role === ROLES.ADMINISTRATOR);
  }

  logActivity({
    user: req.user,
    action: 'STAFF_ACCOUNT_CREATED',
    description: `${req.user.username} created ${role.toLowerCase()} account ${cleanUsername}.`,
    related_record_id: userId,
  });
  return res.status(201).json({
    user_id: userId,
    username: cleanUsername,
    email: user.email,
    role,
    is_active: true,
    contact_number: profile.contact_number,
  });
});

app.patch('/api/users/staff/:userId/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const user = store.users.get(req.params.userId);
  const profile = user ? store.userProfiles.get(user.id) : null;
  if (!user || !profile || ![ROLES.ADMINISTRATOR, ROLES.RESPONDER].includes(profile.role)) {
    return res.status(404).json({ detail: 'Staff account not found.' });
  }
  if (user.id === req.user.id) {
    return res.status(400).json({ detail: 'Administrators cannot change their own staff role or status.' });
  }

  const { role, is_active, contact_number } = req.body || {};
  if (role === undefined && is_active === undefined && contact_number === undefined) {
    return res.status(400).json({ detail: 'Provide a role, account status, or contact number to update.' });
  }
  if (role !== undefined && ![ROLES.ADMINISTRATOR, ROLES.RESPONDER].includes(role)) {
    return res.status(400).json({ role: 'Staff role must be ADMINISTRATOR or RESPONDER.' });
  }
  if (is_active !== undefined && typeof is_active !== 'boolean') {
    return res.status(400).json({ is_active: 'Account status must be true or false.' });
  }
  if (contact_number !== undefined && !String(contact_number).trim()) {
    return res.status(400).json({ contact_number: 'Contact number cannot be empty.' });
  }

  const currentResponder = Array.from(store.responders.values()).find((item) => item.user === user.id);
  const activeAssignments = currentResponder
    ? Array.from(store.incidents.values()).filter(
        (incident) =>
          incident.assigned_responder_id === currentResponder.id &&
          !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(incident.status),
      )
    : [];
  const nextRole = role === undefined ? profile.role : role;
  const nextActive = is_active === undefined ? user.is_active : is_active;
  const nextContactNumber =
    contact_number === undefined ? profile.contact_number : String(contact_number).trim();
  if (nextRole === ROLES.RESPONDER && !nextContactNumber) {
    return res.status(400).json({ contact_number: 'A contact number is required for responders.' });
  }

  if (
    profile.role === ROLES.ADMINISTRATOR &&
    (nextRole !== ROLES.ADMINISTRATOR || !nextActive) &&
    Array.from(store.userProfiles.values()).filter(
      (item) => item.role === ROLES.ADMINISTRATOR && store.users.get(item.user_id)?.is_active,
    ).length <= 1
  ) {
    return res.status(400).json({ detail: 'The last active administrator cannot be demoted or deactivated.' });
  }
  if ((nextRole !== profile.role || !nextActive) && activeAssignments.length > 0) {
    return res.status(400).json({
      detail: 'A responder with active incident assignments cannot be demoted or deactivated.',
    });
  }

  if (nextRole !== profile.role) {
    if (nextRole === ROLES.RESPONDER) {
      const responder = {
        id: newId(),
        user: user.id,
        username: user.username,
        specialization: 'GENERAL',
        contact_number: nextContactNumber,
        availability: 'AVAILABLE',
        assigned_area: profile.address || 'Barangay Bignay',
        latitude: 14.7462,
        longitude: 121.0045,
        location_updated_at: nowIso(),
        created_at: nowIso(),
        updated_at: nowIso(),
      };
      store.responders.set(responder.id, responder);
    } else if (currentResponder) {
      store.responders.delete(currentResponder.id);
    }
    profile.role = nextRole;
  }

  profile.contact_number = nextContactNumber;
  if (currentResponder) currentResponder.contact_number = nextContactNumber;
  const wasActive = user.is_active;
  user.is_active = nextActive;
  profile.updated_at = nowIso();
  if (wasActive !== nextActive || role !== undefined) {
    for (const [sessionId, userId] of store.sessions) {
      if (userId === user.id) store.sessions.delete(sessionId);
    }
    for (const client of wsClients) {
      if (client.userId === user.id) client.ws.close(4003, 'Staff permissions changed');
    }
  }

  logActivity({
    user: req.user,
    action: 'STAFF_ACCOUNT_UPDATED',
    description: `${req.user.username} updated ${user.username}: role ${profile.role}, ${user.is_active ? 'active' : 'inactive'}.`,
    related_record_id: user.id,
  });
  return res.json({
    user_id: user.id,
    username: user.username,
    email: user.email,
    role: profile.role,
    is_active: user.is_active,
    contact_number: profile.contact_number,
  });
});

app.get('/api/users/registrations/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  const list = Array.from(store.pendingRegistrations.values()).map(
    ({ passwordHash, ...application }) => application,
  );
  return res.json(list);
});

app.post('/api/users/registrations/:pk/decision/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const application = store.pendingRegistrations.get(req.params.pk);
  if (!application) return res.status(404).json({ detail: 'Registration application not found.' });

  const { status, rejection_reason = '' } = req.body || {};
  if (!['VERIFIED', 'REJECTED'].includes(status)) {
    return res.status(400).json({ error: 'Status must be VERIFIED or REJECTED.' });
  }
  if (status === 'REJECTED' && !String(rejection_reason).trim()) {
    return res.status(400).json({ rejection_reason: 'A reason is required when rejecting an application.' });
  }

  if (status === 'VERIFIED') {
    const userId = newId();
    const ts = nowIso();
    const user = {
      id: userId,
      username: application.username,
      email: application.email,
      passwordHash: application.passwordHash,
      is_active: true,
      is_superuser: false,
      created_at: ts,
    };
    const profile = {
      id: newId(),
      user_id: userId,
      role: ROLES.RESIDENT,
      contact_number: application.contact_number,
      address: application.address,
      zone_id: application.zone_id,
      zone_name: application.zone_name,
      emergency_contact_name: application.emergency_contact_name,
      emergency_contact_number: application.emergency_contact_number,
      id_verification_status: 'VERIFIED',
      id_front_data: application.id_front_data,
      id_back_data: application.id_back_data,
      id_rejection_reason: '',
      privacy_consent: true,
      privacy_consent_at: application.created_at,
      data_retention_acknowledged: true,
      location_permission: true,
      notification_permission: true,
      last_safety_status: 'UNKNOWN',
      last_safety_at: null,
      created_at: ts,
      updated_at: ts,
    };
    store.users.set(userId, user);
    store.usersByUsername.set(user.username, userId);
    store.userProfiles.set(userId, profile);
    store.pendingRegistrations.delete(application.id);
    logActivity({
      user: req.user,
      action: 'RESIDENT_REGISTRATION_APPROVED',
      description: `${req.user.username} approved resident registration for ${user.username}.`,
      related_record_id: userId,
    });
    return res.json({ status, user: formatProfile(user, profile) });
  }

  store.pendingRegistrations.delete(application.id);
  logActivity({
    user: req.user,
    action: 'RESIDENT_REGISTRATION_REJECTED',
    description: `${req.user.username} rejected resident registration ${application.id}: ${String(rejection_reason).trim()}`,
    related_record_id: application.id,
  });
  return res.json({ status });
});

app.patch('/api/users/residents/:pk/verify-id/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const user = store.users.get(req.params.pk);
  const profile = user ? store.userProfiles.get(user.id) : null;
  if (!user || !profile) return res.status(404).json({ detail: 'Resident not found.' });

  const { status, rejection_reason = '' } = req.body || {};
  if (!['VERIFIED', 'REJECTED'].includes(status)) {
    return res.status(400).json({ error: 'Status must be VERIFIED or REJECTED.' });
  }
  if (status === 'REJECTED' && !String(rejection_reason).trim()) {
    return res.status(400).json({ rejection_reason: 'A reason is required when rejecting an ID.' });
  }

  profile.id_verification_status = status;
  profile.id_rejection_reason = status === 'REJECTED' ? String(rejection_reason).trim() : '';
  profile.updated_at = nowIso();

  logActivity({
    user: req.user,
    action: status === 'VERIFIED' ? 'RESIDENT_ID_VERIFIED' : 'RESIDENT_ID_REJECTED',
    description: `${req.user.username} marked ${user.username}'s ID as ${status}.`,
    related_record_id: user.id,
  });

  createNotification({
    recipient: user,
    type: 'ID_VERIFICATION',
    title: status === 'VERIFIED' ? 'Resident ID Approved' : 'Resident ID Rejected',
    message:
      status === 'VERIFIED'
        ? 'Your Barangay Bignay Resident ID has been verified by the Command Center.'
        : `Your ID submission was rejected: ${profile.id_rejection_reason}`,
    zone_id: profile.zone_id,
  });

  return res.json(formatProfile(user, profile));
});

app.patch('/api/users/residents/:pk/active/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const user = store.users.get(req.params.pk);
  const profile = user ? store.userProfiles.get(user.id) : null;
  if (!user || !profile) return res.status(404).json({ detail: 'Resident not found.' });

  const isActive = req.body?.is_active !== undefined ? Boolean(req.body.is_active) : !user.is_active;
  user.is_active = isActive;

  if (!isActive) {
    for (const [sid, uid] of store.sessions.entries()) {
      if (uid === user.id) store.sessions.delete(sid);
    }
  }

  logActivity({
    user: req.user,
    action: isActive ? 'RESIDENT_ACCOUNT_ACTIVATED' : 'RESIDENT_ACCOUNT_DEACTIVATED',
    description: `${req.user.username} ${isActive ? 'activated' : 'deactivated'} resident account ${user.username}.`,
    related_record_id: user.id,
  });

  return res.json(formatProfile(user, profile));
});

app.post('/api/users/logout/', requireAuth, (req, res) => {
  const user = req.user;
  logActivity({
    user,
    action: 'USER_LOGOUT',
    description: `User ${user.username} logged out.`,
    related_record_id: user.id,
  });
  if (req.sessionId) store.sessions.delete(req.sessionId);
  res.clearCookie('sessionid', { path: '/' });
  return res.status(200).json({ message: 'Successfully logged out.' });
});

// --- Zones ---
app.get('/api/zones/', (_req, res) => {
  return res.json(Array.from(store.zones.values()));
});

app.post('/api/zones/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const { name, code, description = '', center_lat = 14.7462, center_lng = 121.0045, radius_meters = 500, risk_level = 'LOW' } = req.body || {};
  if (!name || !String(name).trim()) {
    return res.status(400).json({ name: ['Zone name is required.'] });
  }
  const id = newId();
  const zone = {
    id,
    name: String(name).trim(),
    code: String(code || `ZN-${store.zones.size + 1}`).trim(),
    description: String(description),
    center_lat: Number(center_lat),
    center_lng: Number(center_lng),
    radius_meters: Number(radius_meters),
    risk_level: ['LOW', 'MODERATE', 'HIGH'].includes(risk_level) ? risk_level : 'LOW',
    created_at: nowIso(),
  };
  store.zones.set(id, zone);
  logActivity({
    user: req.user,
    action: 'ZONE_CREATED',
    description: `${req.user.username} created geographic zone ${zone.name}.`,
    related_record_id: zone.id,
  });
  return res.status(201).json(zone);
});

app.patch('/api/zones/:pk/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const zone = store.zones.get(req.params.pk);
  if (!zone) return res.status(404).json({ detail: 'Zone not found.' });
  const { name, description, risk_level, radius_meters } = req.body || {};
  if (name !== undefined) zone.name = String(name).trim();
  if (description !== undefined) zone.description = String(description);
  if (risk_level !== undefined && ['LOW', 'MODERATE', 'HIGH'].includes(risk_level)) zone.risk_level = risk_level;
  if (radius_meters !== undefined) zone.radius_meters = Number(radius_meters);
  return res.json(zone);
});

// --- Incidents ---
app.get('/api/incidents/', requireRoles(ROLES.RESIDENT, ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  const isAdmin = hasRole(req, ROLES.ADMINISTRATOR);
  const isResponder = hasRole(req, ROLES.RESPONDER);
  const responderProf = isResponder
    ? Array.from(store.responders.values()).find((r) => r.user === req.user.id)
    : null;

  const { status, incident_type, priority, zone_id, search, page, page_size, sort } = req.query;
  const hasPagination = page !== undefined || page_size !== undefined;
  const pageNumber = Number(page ?? 1);
  const pageSize = Number(page_size ?? 25);
  if (
    hasPagination &&
    (!Number.isInteger(pageNumber) ||
      pageNumber < 1 ||
      !Number.isInteger(pageSize) ||
      pageSize < 1 ||
      pageSize > 50)
  ) {
    return res.status(400).json({ detail: 'Page must be positive and page_size must be between 1 and 50.' });
  }

  let list = Array.from(store.incidents.values()).filter((item) => {
    if (isAdmin) return true;
    if (isResponder && responderProf) {
      return item.assigned_responder_id === responderProf.id;
    }
    return item.reporter_id === req.user.id;
  });

  if (status) list = list.filter((i) => i.status === status);
  if (incident_type) list = list.filter((i) => i.incident_type === incident_type);
  if (priority) list = list.filter((i) => i.priority === priority);
  if (zone_id) list = list.filter((i) => i.zone_id === zone_id);
  if (search) {
    const q = String(search).toLowerCase();
    list = list.filter(
      (i) =>
        i.id.toLowerCase().includes(q) ||
        i.description.toLowerCase().includes(q) ||
        i.location.toLowerCase().includes(q) ||
        i.reporter.toLowerCase().includes(q),
    );
  }

  if (String(sort).toLowerCase() === 'priority') {
    list.sort((a, b) => {
      const bScore = calculatePriorityScore({
        incident_type: b.incident_type,
        severity: b.severity,
        reportCount: b.reportCount,
        createdAt: b.created_at,
        pinned: b.pinned,
        escalated: b.escalated,
      });
      const aScore = calculatePriorityScore({
        incident_type: a.incident_type,
        severity: a.severity,
        reportCount: a.reportCount,
        createdAt: a.created_at,
        pinned: a.pinned,
        escalated: a.escalated,
      });
      if (bScore !== aScore) return bScore - aScore;
      return a.created_at < b.created_at ? 1 : -1;
    });
  } else {
    list.sort((a, b) => (a.created_at < b.created_at ? 1 : -1));
  }
  if (hasPagination) {
    const total = list.length;
    const start = (pageNumber - 1) * pageSize;
    return res.json({
      items: list.slice(start, start + pageSize).map(sanitizeIncident),
      total,
      page: pageNumber,
      page_size: pageSize,
    });
  }
  return res.json(list.map(sanitizeIncident));
});

app.post('/api/incidents/', requireRoles(ROLES.RESIDENT, ROLES.ADMINISTRATOR), (req, res) => {
  const {
    incident_type,
    priority,
    description,
    location,
    zone_id,
    latitude = null,
    longitude = null,
    photo_data = '',
    is_sos = false,
    severity = 0,
    is_public = false,
    client_id = '',
  } = req.body || {};

  const errors = {};
  if (!incident_type || !INCIDENT_TYPES.includes(incident_type)) {
    errors.incident_type = [`Must be one of: ${INCIDENT_TYPES.join(', ')}`];
  }
  if (!description || !String(description).trim()) {
    errors.description = ['This field is required.'];
  }
  if (!location || !String(location).trim()) {
    errors.location = ['This field is required.'];
  }
  if (
    Boolean(is_sos) &&
    (latitude === '' ||
      latitude == null ||
      longitude === '' ||
      longitude == null ||
      !Number.isFinite(Number(latitude)) ||
      !Number.isFinite(Number(longitude)) ||
      Number(latitude) < -90 ||
      Number(latitude) > 90 ||
      Number(longitude) < -180 ||
      Number(longitude) > 180)
  ) {
    errors.latitude = ['A valid GPS location is required for an SOS alert.'];
  }
  if (Object.keys(errors).length > 0) {
    return res.status(400).json(errors);
  }

  const chosenPriority = INCIDENT_PRIORITIES.includes(priority)
    ? priority
    : is_sos
      ? 'CRITICAL'
      : 'MEDIUM';
  const gpsZoneId =
    latitude != null && longitude != null
      ? detectZoneId(latitude, longitude, 'unassigned')
      : 'unassigned';
  const resolvedZoneId =
    zone_id && store.zones.has(zone_id)
      ? zone_id
      : gpsZoneId !== 'unassigned'
        ? gpsZoneId
        : req.userProfile?.zone_id || 'zone-1';
  const zone = store.zones.get(resolvedZoneId);

  const ts = nowIso();
  let id;
  do {
    id = `inc-${crypto.randomBytes(6).toString('hex')}`;
  } while (store.incidents.has(id));
  const incident = {
    id,
    reporter: req.user.username,
    reporter_id: req.user.id,
    incident_type,
    priority: chosenPriority,
    description: String(description).trim(),
    location: String(location).trim(),
    zone_id: resolvedZoneId,
    zone_name: zone ? zone.name : 'Purok 1 — Bignay Proper',
    latitude: latitude === '' || latitude == null ? zone?.center_lat ?? 14.7462 : Number(latitude),
    longitude: longitude === '' || longitude == null ? zone?.center_lng ?? 121.0045 : Number(longitude),
    photo_data: String(photo_data || ''),
    is_sos: Boolean(is_sos),
    severity: Math.max(0, Math.min(5, Number(severity) || 0)),
    is_public: Boolean(is_public),
    client_id: String(client_id || '').slice(0, 128),
    duplicateOf: null,
    reportCount: 1,
    priority_score: 0,
    pinned: false,
    escalated: false,
    status: 'SUBMITTED',
    rejection_reason: '',
    cancellation_reason: '',
    assigned_responder_id: null,
    assigned_responder_user_id: null,
    assigned_responder_name: null,
    assigned_responder_specialization: null,
    assigned_responder_contact: null,
    distance_km: null,
    eta_minutes: null,
    timeline: [
      {
        status: 'SUBMITTED',
        actor: req.user.username,
        note: is_sos ? 'One-Tap SOS panic alert submitted with GPS.' : 'Incident report submitted.',
        timestamp: ts,
      },
    ],
    created_at: ts,
    updated_at: ts,
  };

  if (incident.client_id) {
    const existing = Array.from(store.incidents.values()).find((item) => item.client_id === incident.client_id);
    if (existing) return res.status(200).json(sanitizeIncident(existing));
  }

  for (const candidate of store.incidents.values()) {
    if (candidate.status === 'CANCELLED' || candidate.status === 'REJECTED' || candidate.status === 'COMPLETED') continue;
    if (isSameDuplicateIncident(candidate, incident, Number(process.env.DUPLICATE_RADIUS_METERS || 100), Number(process.env.DUPLICATE_WINDOW_MINUTES || 15))) {
      incident.duplicateOf = candidate.duplicateOf || candidate.id;
      const primary = store.incidents.get(incident.duplicateOf);
      if (primary) {
        primary.reportCount = (Number(primary.reportCount) || 1) + 1;
        primary.updated_at = ts;
        primary.priority_score = calculatePriorityScore({
          incident_type: primary.incident_type,
          severity: primary.severity,
          reportCount: primary.reportCount,
          createdAt: primary.created_at,
          pinned: primary.pinned,
          escalated: primary.escalated,
        });
      }
      break;
    }
  }

  incident.priority_score = calculatePriorityScore({
    incident_type: incident.incident_type,
    severity: incident.severity,
    reportCount: incident.reportCount,
    createdAt: incident.created_at,
  });

  store.incidents.set(id, incident);
  store.incidentMessages.set(id, []);

  logActivity({
    user: req.user,
    action: is_sos ? 'SOS_INCIDENT_SUBMITTED' : 'INCIDENT_SUBMITTED',
    description: `${req.user.username} submitted a ${chosenPriority} ${incident.incident_type} incident (${id}).`,
    related_record_id: incident.id,
  });

  notifyAdministrators({
    type: 'INCIDENT_NEW',
    title: `${is_sos ? 'SOS Alert' : 'New Incident'}: ${incident.incident_type} (${chosenPriority})`,
    message: `${req.user.username} reported at ${incident.location}.`,
    related_incident_id: incident.id,
    zone_id: incident.zone_id,
  });

  if (chosenPriority === 'CRITICAL' || incident.is_sos) {
    for (const user of store.users.values()) {
      const prof = store.userProfiles.get(user.id);
      if (prof?.role === ROLES.ADMINISTRATOR) {
        void sendWebPushToUser(user.id, {
          title: `${incident.incident_type} emergency`,
          body: `${req.user.username} reported at ${incident.location}`,
          url: `/?incident=${incident.id}`,
        });
      }
    }
  }

  const payload = sanitizeIncident(incident);
  broadcastEvent(
    'incident:created',
    payload,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === req.user.id,
  );
  return res.status(201).json(payload);
});

app.get('/api/incidents/:pk/suggested-responders/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });
  const ranked = rankResponders(
    Array.from(store.responders.values()),
    incident,
    SPECIALIZATION_BY_INCIDENT,
    calculateDistanceKm,
  )
    .filter(({ responder }) => responder.availability !== 'OFFLINE')
    .map(({ responder, distanceKm, matchRank, matchReason }) => ({
      id: responder.id,
      username: responder.username,
      specialization: responder.specialization,
      availability: responder.availability,
      contact_number: responder.contact_number,
      assigned_area: responder.assigned_area,
      latitude: responder.latitude,
      longitude: responder.longitude,
      distance_km: distanceKm == null ? null : Math.round(distanceKm * 100) / 100,
      eta_minutes: calculateEtaMinutes(distanceKm),
      match_rank: matchRank,
      match_reason: matchReason,
    }));
  return res.json(ranked);
});

app.patch('/api/incidents/:pk/priority/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });
  if (req.body?.pinned !== undefined) incident.pinned = Boolean(req.body.pinned);
  if (req.body?.escalated !== undefined) incident.escalated = Boolean(req.body.escalated);
  if (req.body?.is_public !== undefined) incident.is_public = Boolean(req.body.is_public);
  incident.priority_score = calculatePriorityScore({
    incident_type: incident.incident_type,
    severity: incident.severity,
    reportCount: incident.reportCount,
    createdAt: incident.created_at,
    pinned: incident.pinned,
    escalated: incident.escalated,
  });
  incident.updated_at = nowIso();
  broadcastEvent('incident:updated', sanitizeIncident(incident), (client) => client.role === ROLES.ADMINISTRATOR || client.isSuperuser);
  return res.json(sanitizeIncident(incident));
});

app.post('/api/incidents/:pk/merge/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const primary = store.incidents.get(req.params.pk);
  const duplicateId = String(req.body?.duplicate_id || '');
  const duplicate = store.incidents.get(duplicateId);
  if (!primary || !duplicate) return res.status(404).json({ detail: 'Primary or duplicate incident not found.' });
  duplicate.duplicateOf = primary.id;
  primary.reportCount = (Number(primary.reportCount) || 1) + (Number(duplicate.reportCount) || 1);
  primary.priority_score = calculatePriorityScore({
    incident_type: primary.incident_type,
    severity: primary.severity,
    reportCount: primary.reportCount,
    createdAt: primary.created_at,
  });
  logActivity({
    user: req.user,
    action: 'INCIDENT_DUPLICATE_LINKED',
    description: `Incident ${duplicate.id} linked as duplicate of ${primary.id}.`,
    related_record_id: primary.id,
  });
  return res.json(sanitizeIncident(primary));
});

app.post('/api/incidents/:pk/unlink/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });
  incident.duplicateOf = null;
  incident.reportCount = 1;
  incident.priority_score = calculatePriorityScore({
    incident_type: incident.incident_type,
    severity: incident.severity,
    reportCount: 1,
    createdAt: incident.created_at,
  });
  return res.json(sanitizeIncident(incident));
});

app.get('/api/incidents/map-markers/', requireRoles(ROLES.RESIDENT, ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  const isAdmin = hasRole(req, ROLES.ADMINISTRATOR);
  const isResponder = hasRole(req, ROLES.RESPONDER);
  const requesterResponder = isResponder
    ? Array.from(store.responders.values()).find((item) => item.user === req.user.id)
    : null;
  let markers = [];
  for (const incident of store.incidents.values()) {
    if (incident.duplicateOf) continue;
    let allowed = isAdmin;
    let exact = isAdmin;
    if (isResponder) {
      allowed =
        incident.assigned_responder_id === requesterResponder?.id ||
        incident.zone_id === requesterResponder?.assigned_area ||
        !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(incident.status);
      exact = allowed;
    } else if (!isAdmin) {
      const own = incident.reporter_id === req.user.id;
      const profile = store.userProfiles.get(req.user.id);
      const distanceKm = haversineDistanceKm(
        profile?.latitude,
        profile?.longitude,
        incident.latitude,
        incident.longitude,
      );
      allowed =
        own ||
        (['VERIFIED', 'ASSIGNED', 'ACCEPTED', 'EN_ROUTE', 'ARRIVED'].includes(incident.status) &&
          (incident.is_public || incident.zone_id === profile?.zone_id || (distanceKm != null && distanceKm <= 2)));
      exact = own;
    }
    if (!allowed || incident.latitude == null || incident.longitude == null) continue;
    const visibleCoordinates = exact
      ? { latitude: incident.latitude, longitude: incident.longitude }
      : obfuscateResidentLocation(incident.latitude, incident.longitude, false);
    const reportCount = Number(incident.reportCount) || 1;
    markers.push({
      id: incident.id,
      incident_type: incident.incident_type,
      status: incident.status,
      created_at: incident.created_at,
      zone_id: incident.zone_id,
      zone_name: incident.zone_name,
      report_count: reportCount,
      is_public: Boolean(incident.is_public),
      ...visibleCoordinates,
      ...(isAdmin
        ? { reporter: incident.reporter, reporter_id: incident.reporter_id, description: incident.description }
        : isResponder
          ? { reporter: incident.reporter, description: incident.description }
          : {}),
    });
  }
  if (req.query.type) {
    markers = markers.filter((marker) => marker.incident_type === String(req.query.type).toUpperCase());
  }
  return res.json(markers);
});

app.post('/api/incidents/:pk/arrival-confirm/', requireRoles(ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });
  const responder = Array.from(store.responders.values()).find((item) =>
    item.user === req.user.id ||
    (hasRole(req, ROLES.ADMINISTRATOR) && item.id === req.body?.responder_id),
  );
  if (!hasRole(req, ROLES.ADMINISTRATOR) && incident.assigned_responder_id !== responder?.id) {
    return res.status(403).json({ detail: 'Only the assigned responder can confirm arrival.' });
  }
  const previous = incident.status;
  incident.status = 'ARRIVED';
  appendIncidentTimeline(
    incident,
    'ARRIVED',
    req.user.username,
    'Responder confirmed arrival at the incident location.',
  );
  logActivity({
    user: req.user,
    action: 'INCIDENT_STATUS_UPDATED',
    description: `Incident ${incident.id} changed from ${previous} to ARRIVED.`,
    related_record_id: incident.id,
  });
  broadcastEvent('incident:updated', sanitizeIncident(incident), (client) =>
    client.role === ROLES.ADMINISTRATOR || client.isSuperuser || client.userId === incident.reporter_id || client.userId === incident.assigned_responder_user_id,
  );
  return res.json(sanitizeIncident(incident));
});

app.get('/api/incidents/:pk/', requireRoles(ROLES.RESIDENT, ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Not found.' });

  const isAdmin = hasRole(req, ROLES.ADMINISTRATOR);
  const isReporter = incident.reporter_id === req.user.id;
  const responderProf = Array.from(store.responders.values()).find((r) => r.user === req.user.id);
  const isAssignedResponder = responderProf && incident.assigned_responder_id === responderProf.id;

  if (!isAdmin && !isReporter && !isAssignedResponder) {
    return res.status(403).json({ detail: 'You do not have permission to view this incident.' });
  }
  return res.json(sanitizeIncident(incident));
});

app.patch('/api/incidents/:pk/status/', requireRoles(ROLES.ADMINISTRATOR, ROLES.RESPONDER), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Not found.' });

  const isAdmin = hasRole(req, ROLES.ADMINISTRATOR);
  const responderProf = Array.from(store.responders.values()).find((r) => r.user === req.user.id);
  const isAssignedResponder = responderProf && incident.assigned_responder_id === responderProf.id;

  if (!isAdmin && !isAssignedResponder) {
    return res.status(403).json({ detail: 'Only admins or the assigned responder can update status.' });
  }

  const newStatus = req.body?.status ?? incident.status;
  if (!INCIDENT_STATUSES.includes(newStatus)) {
    return res.status(400).json({ status: [`Must be one of: ${INCIDENT_STATUSES.join(', ')}`] });
  }

  if (!isAdmin && !['ACCEPTED', 'EN_ROUTE', 'ARRIVED', 'COMPLETED'].includes(newStatus)) {
    return res.status(403).json({ detail: 'Responders can only update dispatch progress statuses.' });
  }

  const cancellationReason =
    req.body?.cancellation_reason !== undefined
      ? String(req.body.cancellation_reason)
      : incident.cancellation_reason;
  const rejectionReason =
    req.body?.rejection_reason !== undefined
      ? String(req.body.rejection_reason)
      : incident.rejection_reason;

  if (newStatus === 'CANCELLED' && !cancellationReason.trim()) {
    return res.status(400).json({
      cancellation_reason: ['A reason is required when cancelling an incident.'],
    });
  }
  if (newStatus === 'REJECTED' && !rejectionReason.trim()) {
    return res.status(400).json({
      rejection_reason: ['A reason is required when rejecting an incident.'],
    });
  }

  const previousStatus = incident.status;
  incident.status = newStatus;
  incident.cancellation_reason = cancellationReason;
  incident.rejection_reason = rejectionReason;
  if (req.body?.priority && isAdmin && INCIDENT_PRIORITIES.includes(req.body.priority)) {
    incident.priority = req.body.priority;
  }
  incident.updated_at = nowIso();

  // Keep responder availability synced during dispatch lifecycle
  if (incident.assigned_responder_id && store.responders.has(incident.assigned_responder_id)) {
    const resp = store.responders.get(incident.assigned_responder_id);
    if (newStatus === 'EN_ROUTE' || newStatus === 'ARRIVED' || newStatus === 'ACCEPTED') {
      resp.availability = 'RESPONDING';
      resp.updated_at = nowIso();
    } else if (newStatus === 'COMPLETED' || newStatus === 'CANCELLED') {
      resp.availability = 'AVAILABLE';
      resp.updated_at = nowIso();
    }
    broadcastEvent(
      'responder:updated',
      resp,
      (client) =>
        client.role === ROLES.ADMINISTRATOR ||
        client.isSuperuser ||
        client.userId === resp.user,
    );
  }

  if (previousStatus !== incident.status) {
    const note =
      req.body?.note ||
      (newStatus === 'REJECTED'
        ? `Rejected: ${rejectionReason}`
        : newStatus === 'CANCELLED'
          ? `Cancelled: ${cancellationReason}`
          : `Status updated from ${previousStatus} to ${newStatus}.`);

    appendIncidentTimeline(incident, newStatus, req.user.username, note, incident.updated_at);

    logActivity({
      user: req.user,
      action: 'INCIDENT_STATUS_UPDATED',
      description: `Incident ${incident.id} status changed from ${previousStatus} to ${incident.status}.`,
      related_record_id: incident.id,
    });

    const reporterUser = store.users.get(incident.reporter_id);
    createNotification({
      recipient: reporterUser,
      type: 'INCIDENT_STATUS',
      title: `Incident ${incident.id} Status: ${incident.status}`,
      message: note,
      related_incident_id: incident.id,
      zone_id: incident.zone_id,
    });
  }

  const payload = sanitizeIncident(incident);
  broadcastEvent(
    'incident:updated',
    payload,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === incident.reporter_id ||
      client.userId === incident.assigned_responder_user_id,
  );
  return res.json(payload);
});

app.post('/api/incidents/:pk/assign/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });

  const { responder_id } = req.body || {};
  const responder = responder_id ? store.responders.get(responder_id) : null;
  if (!responder) {
    return res.status(400).json({ responder_id: ['Valid responder_id is required.'] });
  }

  const dist = calculateDistanceKm(
    responder.latitude,
    responder.longitude,
    incident.latitude,
    incident.longitude,
  );
  const eta = calculateEtaMinutes(dist);

  incident.assigned_responder_id = responder.id;
  incident.assigned_responder_user_id = responder.user;
  incident.assigned_responder_name = responder.username;
  incident.assigned_responder_specialization = responder.specialization;
  incident.assigned_responder_contact = responder.contact_number;
  incident.distance_km = dist;
  incident.eta_minutes = eta;
  incident.status = 'ASSIGNED';
  incident.updated_at = nowIso();
  appendIncidentTimeline(
    incident,
    'ASSIGNED',
    req.user.username,
    `Assigned to ${responder.username} (${responder.specialization}${dist != null ? `, ${dist} km · ETA ${eta} min` : ''}).`,
    incident.updated_at,
  );

  responder.availability = 'ASSIGNED';
  responder.updated_at = nowIso();

  logActivity({
    user: req.user,
    action: 'RESPONDER_ASSIGNED',
    description: `Assigned ${responder.username} to incident ${incident.id}.`,
    related_record_id: incident.id,
  });

  const respUser = store.users.get(responder.user);
  createNotification({
    recipient: respUser,
    type: 'RESPONDER_ASSIGNED',
    title: `New Dispatch Assignment (${incident.incident_type})`,
    message: `Assigned to ${incident.location} (${incident.priority} priority${eta ? `, ETA ~${eta} min` : ''}).`,
    related_incident_id: incident.id,
    zone_id: incident.zone_id,
  });
  void sendWebPushToUser(responder.user, {
    title: `Dispatch: ${incident.incident_type}`,
    body: `${incident.location}${eta ? ` · ETA ${eta} min` : ''}`,
    url: `/?incident=${incident.id}`,
  });

  const reporterUser = store.users.get(incident.reporter_id);
  createNotification({
    recipient: reporterUser,
    type: 'INCIDENT_STATUS',
    title: `Responder Assigned to ${incident.id}`,
    message: `${responder.username} (${responder.specialization}) has been dispatched${eta ? `, estimated arrival ${eta} min` : ''}.`,
    related_incident_id: incident.id,
    zone_id: incident.zone_id,
  });

  const payload = sanitizeIncident(incident);
  broadcastEvent(
    'incident:updated',
    payload,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === incident.reporter_id ||
      client.userId === responder.user,
  );
  broadcastEvent(
    'responder:updated',
    responder,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === responder.user,
  );
  return res.json(payload);
});

// Two-Way Incident Messaging
app.get('/api/incidents/:pk/messages/', requireRoles(ROLES.RESIDENT, ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });
  if (!canAccessIncident(req, incident)) {
    return res.status(403).json({ detail: 'You do not have permission to view these messages.' });
  }
  return res.json(store.incidentMessages.get(incident.id) || []);
});

app.post('/api/incidents/:pk/messages/', requireRoles(ROLES.RESIDENT, ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  const incident = store.incidents.get(req.params.pk);
  if (!incident) return res.status(404).json({ detail: 'Incident not found.' });
  if (!canAccessIncident(req, incident)) {
    return res.status(403).json({ detail: 'You do not have permission to post messages for this incident.' });
  }

  const { message } = req.body || {};
  if (!message || !String(message).trim()) {
    return res.status(400).json({ message: ['Message cannot be empty.'] });
  }

  const entry = {
    id: newId(),
    incident_id: incident.id,
    sender_id: req.user.id,
    sender_username: req.user.username,
    sender_role: req.userProfile?.role || ROLES.ADMINISTRATOR,
    message: String(message).trim(),
    created_at: nowIso(),
  };

  if (!store.incidentMessages.has(incident.id)) {
    store.incidentMessages.set(incident.id, []);
  }
  store.incidentMessages.get(incident.id).push(entry);

  // Notify other participants
  if (incident.reporter_id !== req.user.id) {
    createNotification({
      recipient: store.users.get(incident.reporter_id),
      type: 'MESSAGE',
      title: `New Message on Incident ${incident.id}`,
      message: `${req.user.username}: ${entry.message}`,
      related_incident_id: incident.id,
      zone_id: incident.zone_id,
    });
  }
  if (incident.assigned_responder_user_id && incident.assigned_responder_user_id !== req.user.id) {
    createNotification({
      recipient: store.users.get(incident.assigned_responder_user_id),
      type: 'MESSAGE',
      title: `New Message on Incident ${incident.id}`,
      message: `${req.user.username}: ${entry.message}`,
      related_incident_id: incident.id,
      zone_id: incident.zone_id,
    });
  }
  if (!hasRole(req, ROLES.ADMINISTRATOR)) {
    notifyAdministrators({
      type: 'MESSAGE',
      title: `Message on Incident ${incident.id}`,
      message: `${req.user.username}: ${entry.message}`,
      related_incident_id: incident.id,
      zone_id: incident.zone_id,
    });
  }

  broadcastEvent(
    'incident:message',
    entry,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === incident.reporter_id ||
      client.userId === incident.assigned_responder_user_id,
  );
  return res.status(201).json(entry);
});

// --- Responders ---
app.get('/api/responders/me/', requireRoles(ROLES.RESPONDER), (req, res) => {
  const prof = Array.from(store.responders.values()).find((r) => r.user === req.user.id);
  if (!prof) return res.status(404).json({ detail: 'ResponderProfile not found.' });
  return res.json(prof);
});

app.patch('/api/responders/me/availability/', requireRoles(ROLES.RESPONDER), (req, res) => {
  const profile = Array.from(store.responders.values()).find((r) => r.user === req.user.id);
  if (!profile) return res.status(404).json({ detail: 'ResponderProfile not found.' });

  const previousAvailability = profile.availability;
  const nextAvailability = req.body?.availability;
  if (!RESPONDER_AVAILABILITIES.includes(nextAvailability)) {
    return res.status(400).json({ availability: [`Must be one of: ${RESPONDER_AVAILABILITIES.join(', ')}`] });
  }
  profile.availability = nextAvailability;
  profile.updated_at = nowIso();

  if (previousAvailability !== profile.availability) {
    logActivity({
      user: req.user,
      action: 'RESPONDER_AVAILABILITY_UPDATED',
      description: `${req.user.username} changed availability from ${previousAvailability} to ${profile.availability}.`,
      related_record_id: profile.id,
    });
    notifyAdministrators({
      type: 'RESPONDER_AVAILABILITY',
      title: `Responder ${req.user.username} is ${profile.availability}`,
      message: `Availability updated from ${previousAvailability} to ${profile.availability}.`,
    });
  }

  broadcastEvent(
    'responder:updated',
    profile,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === profile.user,
  );
  return res.json(profile);
});

app.patch('/api/responders/me/location/', requireRoles(ROLES.RESPONDER, ROLES.ADMINISTRATOR), (req, res) => {
  let profile = null;
  if (req.body?.responder_id && hasRole(req, ROLES.ADMINISTRATOR)) {
    profile = store.responders.get(req.body.responder_id);
  } else {
    profile = Array.from(store.responders.values()).find((r) => r.user === req.user.id);
  }
  if (!profile) return res.status(404).json({ detail: 'ResponderProfile not found.' });

  const { latitude, longitude, accuracy } = req.body || {};
  if (
    latitude == null ||
    longitude == null ||
    !Number.isFinite(Number(latitude)) ||
    !Number.isFinite(Number(longitude)) ||
    Number(latitude) < -90 ||
    Number(latitude) > 90 ||
    Number(longitude) < -180 ||
    Number(longitude) > 180
  ) {
    return res.status(400).json({ error: 'Valid latitude and longitude are required.' });
  }
  updateResponderLocation(profile, Number(latitude), Number(longitude), Number(accuracy));
  return res.json(profile);
});

app.get('/api/responders/', requireAuth, (req, res) => {
  const { incident_id } = req.query;
  const targetIncident = incident_id ? store.incidents.get(String(incident_id)) : null;

  if (incident_id) {
    if (!targetIncident) return res.status(404).json({ detail: 'Incident not found.' });
    if (!canAccessIncident(req, targetIncident)) {
      return res.status(403).json({ detail: 'You do not have permission to view responder candidates.' });
    }
  }

  let list = Array.from(store.responders.values()).map((r) => {
    if (!targetIncident) return r;
    const dist = calculateDistanceKm(r.latitude, r.longitude, targetIncident.latitude, targetIncident.longitude);
    const eta = calculateEtaMinutes(dist);
    const preferred = SPECIALIZATION_BY_INCIDENT[targetIncident.incident_type] || ['GENERAL'];
    const isQualified = preferred.includes(r.specialization);
    return {
      ...r,
      distance_km: dist,
      eta_minutes: eta,
      is_qualified: isQualified,
    };
  });

  if (targetIncident) {
    list.sort((a, b) => {
      // Available first, then qualified, then nearest distance
      const aAvail = a.availability === 'AVAILABLE' ? 0 : 1;
      const bAvail = b.availability === 'AVAILABLE' ? 0 : 1;
      if (aAvail !== bAvail) return aAvail - bAvail;
      if (a.is_qualified !== b.is_qualified) return a.is_qualified ? -1 : 1;
      return (a.distance_km ?? 999) - (b.distance_km ?? 999);
    });
  }

  return res.json(list.map((r) => sanitizeResponderForViewer(r, req)));
});

app.post('/api/responders/', requireRoles(ROLES.ADMINISTRATOR), async (req, res) => {
  const {
    user: targetUserId,
    username,
    password,
    email = '',
    specialization,
    contact_number,
    availability = 'AVAILABLE',
    assigned_area = '',
    latitude = 14.7462,
    longitude = 121.0045,
  } = req.body || {};

  let targetUser = targetUserId ? store.users.get(String(targetUserId)) : null;

  if (!targetUser && username) {
    const cleanUsername = String(username).trim();
    if (store.usersByUsername.has(cleanUsername)) {
      return res.status(400).json({ username: ['A user with that username already exists.'] });
    }
    if (!password || String(password).length < 8) {
      return res.status(400).json({ password: ['Password must be at least 8 characters.'] });
    }
    const uid = newId();
    const ts = nowIso();
    targetUser = {
      id: uid,
      username: cleanUsername,
      email: String(email),
      passwordHash: await bcrypt.hash(String(password), 8),
      is_active: true,
      is_superuser: false,
      created_at: ts,
    };
    store.users.set(uid, targetUser);
    store.usersByUsername.set(cleanUsername, uid);
    store.userProfiles.set(uid, {
      id: `prof-${uid}`,
      user_id: uid,
      role: ROLES.RESPONDER,
      contact_number: String(contact_number || ''),
      address: String(assigned_area || 'Barangay Bignay Station'),
      zone_id: 'zone-1',
      zone_name: store.zones.get('zone-1').name,
      emergency_contact_name: '',
      emergency_contact_number: '',
      id_verification_status: 'VERIFIED',
      id_front_data: '',
      id_back_data: '',
      id_rejection_reason: '',
      privacy_consent: true,
      privacy_consent_at: ts,
      data_retention_acknowledged: true,
      location_permission: true,
      notification_permission: true,
      last_safety_status: 'SAFE',
      last_safety_at: ts,
      created_at: ts,
      updated_at: ts,
    });
  }

  const errors = {};
  if (!targetUser) errors.user = ['Existing user ID or new username + password is required.'];
  if (!specialization || !RESPONDER_SPECIALIZATIONS.includes(specialization)) {
    errors.specialization = [`Must be one of: ${RESPONDER_SPECIALIZATIONS.join(', ')}`];
  }
  if (!contact_number || !String(contact_number).trim()) {
    errors.contact_number = ['Contact number is required.'];
  }
  if (!RESPONDER_AVAILABILITIES.includes(availability)) {
    errors.availability = [`Must be one of: ${RESPONDER_AVAILABILITIES.join(', ')}`];
  }
  if (Object.keys(errors).length > 0) return res.status(400).json(errors);

  const ts = nowIso();
  const id = newId();
  const profile = {
    id,
    user: targetUser.id,
    username: targetUser.username,
    specialization,
    contact_number: String(contact_number),
    availability,
    assigned_area: String(assigned_area || ''),
    latitude: Number(latitude),
    longitude: Number(longitude),
    location_updated_at: ts,
    created_at: ts,
    updated_at: ts,
  };
  store.responders.set(id, profile);

  logActivity({
    user: req.user,
    action: 'RESPONDER_PROFILE_CREATED',
    description: `${req.user.username} created responder profile for ${targetUser.username}.`,
    related_record_id: profile.id,
  });

  broadcastEvent(
    'responder:updated',
    profile,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === profile.user,
  );
  return res.status(201).json(profile);
});

function updateResponderAdmin(req, res) {
  const profile = store.responders.get(req.params.pk);
  if (!profile) return res.status(404).json({ detail: 'Not found.' });

  const { specialization, contact_number, availability, assigned_area, latitude, longitude } = req.body || {};
  if (specialization !== undefined && RESPONDER_SPECIALIZATIONS.includes(specialization)) {
    profile.specialization = specialization;
  }
  if (contact_number !== undefined) profile.contact_number = String(contact_number);
  if (availability !== undefined && RESPONDER_AVAILABILITIES.includes(availability)) {
    profile.availability = availability;
  }
  if (assigned_area !== undefined) profile.assigned_area = String(assigned_area);
  if (latitude !== undefined && longitude !== undefined) {
    profile.latitude = Number(latitude);
    profile.longitude = Number(longitude);
    profile.location_updated_at = nowIso();
  }
  profile.updated_at = nowIso();

  logActivity({
    user: req.user,
    action: 'RESPONDER_PROFILE_UPDATED',
    description: `${req.user.username} updated responder profile ${profile.username}.`,
    related_record_id: profile.id,
  });

  broadcastEvent(
    'responder:updated',
    profile,
    (client) =>
      client.role === ROLES.ADMINISTRATOR ||
      client.isSuperuser ||
      client.userId === profile.user,
  );
  return res.json(profile);
}

app.put('/api/responders/:pk/', requireRoles(ROLES.ADMINISTRATOR), updateResponderAdmin);
app.patch('/api/responders/:pk/', requireRoles(ROLES.ADMINISTRATOR), updateResponderAdmin);

app.delete('/api/responders/:pk/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const profile = store.responders.get(req.params.pk);
  if (!profile) return res.status(404).json({ detail: 'Not found.' });
  store.responders.delete(profile.id);

  logActivity({
    user: req.user,
    action: 'RESPONDER_PROFILE_DELETED',
    description: `${req.user.username} deleted responder profile ${profile.username}.`,
    related_record_id: profile.id,
  });

  return res.status(204).send();
});

// --- Announcements & Zone-Based Alerts ---
app.get('/api/announcements/active/', (req, res) => {
  let allowedAudiences = ['ALL'];
  let userZoneId = '';
  const isAdmin = req.user && (req.user.is_superuser || req.userProfile?.role === ROLES.ADMINISTRATOR);

  if (req.user) {
    const role = req.userProfile?.role;
    userZoneId = req.userProfile?.zone_id || '';
    if (isAdmin) {
      allowedAudiences = ['ALL', 'RESIDENTS', 'RESPONDERS'];
    } else if (role === ROLES.RESIDENT) {
      allowedAudiences = ['ALL', 'RESIDENTS'];
    } else if (role === ROLES.RESPONDER) {
      allowedAudiences = ['ALL', 'RESPONDERS'];
    }
  }

  const active = Array.from(store.announcements.values())
    .filter((a) => {
      if (!a.is_active) return false;
      if (!allowedAudiences.includes(a.target_audience)) return false;
      if (!isAdmin && a.target_zone_id && a.target_zone_id !== userZoneId) {
        return false;
      }
      return true;
    })
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1));

  return res.json(active);
});

app.get('/api/announcements/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  const list = Array.from(store.announcements.values()).sort((a, b) =>
    a.created_at < b.created_at ? 1 : -1,
  );
  return res.json(list);
});

app.post('/api/announcements/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const {
    title,
    message,
    target_audience = 'ALL',
    target_zone_id = '',
    is_active = true,
  } = req.body || {};

  const errors = {};
  if (!title || !String(title).trim()) errors.title = ['This field is required.'];
  if (!message || !String(message).trim()) errors.message = ['This field is required.'];
  if (!ANNOUNCEMENT_AUDIENCES.includes(target_audience)) {
    errors.target_audience = [`Must be one of: ${ANNOUNCEMENT_AUDIENCES.join(', ')}`];
  }
  if (target_zone_id && !store.zones.has(target_zone_id)) {
    errors.target_zone_id = ['Select a valid target zone.'];
  }
  if (Object.keys(errors).length > 0) return res.status(400).json(errors);

  const zone = target_zone_id ? store.zones.get(target_zone_id) : null;
  const ts = nowIso();
  const id = newId();
  const item = {
    id,
    title: String(title).trim(),
    message: String(message).trim(),
    target_audience,
    target_zone_id: zone ? zone.id : '',
    target_zone_name: zone ? zone.name : 'All Zones',
    is_active: Boolean(is_active),
    created_at: ts,
    updated_at: ts,
    creator: req.user.username,
    creator_id: req.user.id,
  };
  store.announcements.set(id, item);

  logActivity({
    user: req.user,
    action: 'ANNOUNCEMENT_CREATED',
    description: `${req.user.username} created announcement "${item.title}" for ${item.target_audience} (${item.target_zone_name}).`,
    related_record_id: item.id,
  });

  deliverAnnouncement(item, req.user.id);

  return res.status(201).json(item);
});

function updateAnnouncement(req, res) {
  const item = store.announcements.get(req.params.pk);
  if (!item) return res.status(404).json({ detail: 'Not found.' });

  const { title, message, target_audience, target_zone_id, is_active } = req.body || {};
  const previous = {
    is_active: item.is_active,
    target_audience: item.target_audience,
    target_zone_id: item.target_zone_id,
  };
  if (target_audience !== undefined && !ANNOUNCEMENT_AUDIENCES.includes(target_audience)) {
    return res.status(400).json({ target_audience: ['Select a valid target audience.'] });
  }
  if (target_zone_id && !store.zones.has(target_zone_id)) {
    return res.status(400).json({ target_zone_id: ['Select a valid target zone.'] });
  }
  if (title !== undefined) item.title = String(title).trim();
  if (message !== undefined) item.message = String(message).trim();
  if (target_audience !== undefined && ANNOUNCEMENT_AUDIENCES.includes(target_audience)) {
    item.target_audience = target_audience;
  }
  if (target_zone_id !== undefined) {
    const z = target_zone_id ? store.zones.get(target_zone_id) : null;
    item.target_zone_id = z ? z.id : '';
    item.target_zone_name = z ? z.name : 'All Zones';
  }
  if (is_active !== undefined) item.is_active = Boolean(is_active);
  item.updated_at = nowIso();

  logActivity({
    user: req.user,
    action: 'ANNOUNCEMENT_UPDATED',
    description: `${req.user.username} updated announcement: ${item.title}.`,
    related_record_id: item.id,
  });

  if (
    item.is_active &&
    (!previous.is_active ||
      previous.target_audience !== item.target_audience ||
      previous.target_zone_id !== item.target_zone_id)
  ) {
    deliverAnnouncement(item, req.user.id);
  } else {
    broadcastEvent(
      'announcement:new',
      item,
      (client) => {
        if (!client.userId) return false;
        if (client.role === ROLES.ADMINISTRATOR || client.isSuperuser) return true;
        const roleMatches =
          item.target_audience === 'ALL' ||
          (item.target_audience === 'RESIDENTS' && client.role === ROLES.RESIDENT) ||
          (item.target_audience === 'RESPONDERS' && client.role === ROLES.RESPONDER);
        return roleMatches && (!item.target_zone_id || client.zoneId === item.target_zone_id);
      },
    );
  }

  return res.json(item);
}

app.put('/api/announcements/:pk/', requireRoles(ROLES.ADMINISTRATOR), updateAnnouncement);
app.patch('/api/announcements/:pk/', requireRoles(ROLES.ADMINISTRATOR), updateAnnouncement);

app.delete('/api/announcements/:pk/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const item = store.announcements.get(req.params.pk);
  if (!item) return res.status(404).json({ detail: 'Not found.' });
  store.announcements.delete(item.id);
  logActivity({
    user: req.user,
    action: 'ANNOUNCEMENT_DELETED',
    description: `${req.user.username} deleted announcement: ${item.title}.`,
    related_record_id: item.id,
  });
  return res.status(204).send();
});

// --- Personal Notifications (Phase 4) ---
app.post('/api/push/subscriptions/', requireAuth, (req, res) => {
  const subscription = req.body?.subscription;
  if (!subscription?.endpoint || !subscription?.keys?.p256dh || !subscription?.keys?.auth) {
    return res.status(400).json({ subscription: ['A valid Web Push subscription is required.'] });
  }
  const id = String(subscription.endpoint);
  store.pushSubscriptions.set(id, {
    id,
    user_id: req.user.id,
    subscription,
    created_at: nowIso(),
  });
  return res.status(201).json({
    subscribed: true,
    vapidPublicKey: process.env.VAPID_PUBLIC_KEY || null,
  });
});

app.get('/api/push/vapid-public-key/', (_req, res) => {
  return res.json({ publicKey: process.env.VAPID_PUBLIC_KEY || null });
});

app.get('/api/notifications/', requireAuth, (req, res) => {
  const mine = store.notifications.filter((n) => n.recipient_id === req.user.id);
  const unread_count = mine.filter((n) => !n.is_read).length;
  return res.json({ items: mine, unread_count });
});

app.patch('/api/notifications/:pk/read/', requireAuth, (req, res) => {
  const note = store.notifications.find(
    (n) => n.id === req.params.pk && n.recipient_id === req.user.id,
  );
  if (!note) return res.status(404).json({ detail: 'Notification not found.' });
  note.is_read = true;
  return res.json(note);
});

app.post('/api/notifications/read-all/', requireAuth, (req, res) => {
  for (const n of store.notifications) {
    if (n.recipient_id === req.user.id) n.is_read = true;
  }
  return res.json({ message: 'All notifications marked as read.' });
});

// --- Hotlines & Evacuation Centers ---
app.get('/api/hotlines/', (_req, res) => {
  return res.json(Array.from(store.hotlines.values()));
});

app.post('/api/hotlines/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const { name, category = 'BARANGAY', phone = '', mobile = '', description = '', is_primary = false } = req.body || {};
  if (!name || !String(name).trim()) return res.status(400).json({ name: ['Name is required.'] });
  const id = newId();
  const item = {
    id,
    name: String(name).trim(),
    category: String(category),
    phone: String(phone),
    mobile: String(mobile),
    description: String(description),
    is_primary: Boolean(is_primary),
  };
  store.hotlines.set(id, item);
  return res.status(201).json(item);
});

app.delete('/api/hotlines/:pk/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  if (!store.hotlines.has(req.params.pk)) return res.status(404).json({ detail: 'Not found.' });
  store.hotlines.delete(req.params.pk);
  return res.status(204).send();
});

app.get('/api/evacuation-centers/', (_req, res) => {
  return res.json(Array.from(store.evacuationCenters.values()));
});

app.post('/api/evacuation-centers/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const {
    name,
    address,
    zone_id = 'zone-1',
    capacity = 300,
    occupancy = 0,
    status = 'OPEN',
    amenities = '',
    contact_person = '',
    contact_number = '',
    latitude = 14.7465,
    longitude = 121.005,
  } = req.body || {};
  if (!name || !address) return res.status(400).json({ error: 'Name and address are required.' });
  const zone = store.zones.get(zone_id);
  const id = newId();
  const center = {
    id,
    name: String(name).trim(),
    address: String(address).trim(),
    zone_id,
    zone_name: zone ? zone.name : 'Purok 1',
    capacity: Number(capacity),
    occupancy: Number(occupancy),
    status: ['OPEN', 'STANDBY', 'FULL', 'CLOSED'].includes(status) ? status : 'OPEN',
    amenities: String(amenities),
    contact_person: String(contact_person),
    contact_number: String(contact_number),
    latitude: Number(latitude),
    longitude: Number(longitude),
  };
  store.evacuationCenters.set(id, center);
  return res.status(201).json(center);
});

app.patch('/api/evacuation-centers/:pk/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const center = store.evacuationCenters.get(req.params.pk);
  if (!center) return res.status(404).json({ detail: 'Not found.' });
  const { occupancy, capacity, status } = req.body || {};
  if (occupancy !== undefined) center.occupancy = Math.max(0, Number(occupancy));
  if (capacity !== undefined) center.capacity = Math.max(1, Number(capacity));
  if (status !== undefined && ['OPEN', 'STANDBY', 'FULL', 'CLOSED'].includes(status)) center.status = status;
  return res.json(center);
});

// --- Dashboard Stats & CSV Reports ---
app.get('/api/analytics/response-times/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const from = req.query.from ? new Date(String(req.query.from)).getTime() : null;
  const to = req.query.to ? new Date(String(req.query.to)).getTime() : null;
  const zoneFilter = req.query.zone ? String(req.query.zone) : '';
  const typeFilter = req.query.type ? String(req.query.type).toUpperCase() : '';
  const groups = new Map();
  for (const incident of store.incidents.values()) {
    const created = new Date(incident.created_at).getTime();
    if (from != null && (!Number.isFinite(created) || created < from)) continue;
    if (to != null && (!Number.isFinite(created) || created > to)) continue;
    if (zoneFilter && incident.zone_id !== zoneFilter) continue;
    if (typeFilter && incident.incident_type !== typeFilter) continue;
    const key = `${incident.zone_id}|${incident.incident_type}`;
    if (!groups.has(key)) {
      groups.set(key, { zone_id: incident.zone_id, zone_name: incident.zone_name, incident_type: incident.incident_type, durations: [] });
    }
    groups.get(key).durations.push(calculateResponseDurations(incident.timeline, incident.created_at));
  }
  const summarizeField = (rows, field) => {
    const values = rows.map((row) => row[field]).filter((value) => Number.isFinite(value));
    if (!values.length) return { avg: null, median: null, count: 0 };
    const sorted = [...values].sort((a, b) => a - b);
    const midpoint = Math.floor(sorted.length / 2);
    const median = sorted.length % 2
      ? sorted[midpoint]
      : (sorted[midpoint - 1] + sorted[midpoint]) / 2;
    return {
      avg: Math.round((values.reduce((sum, value) => sum + value, 0) / values.length) * 100) / 100,
      median: Math.round(median * 100) / 100,
      count: values.length,
    };
  };
  const items = Array.from(groups.values()).map((group) => ({
    zone_id: group.zone_id,
    zone_name: group.zone_name,
    incident_type: group.incident_type,
    report_to_verify: summarizeField(group.durations, 'reportToVerifyMinutes'),
    verify_to_dispatch: summarizeField(group.durations, 'verifyToDispatchMinutes'),
    dispatch_to_arrival: summarizeField(group.durations, 'dispatchToArrivalMinutes'),
    arrival_to_resolution: summarizeField(group.durations, 'arrivalToResolutionMinutes'),
    total: summarizeField(group.durations, 'totalMinutes'),
  }));
  return res.json(items);
});

app.get('/api/dashboard/stats/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  const allIncidents = Array.from(store.incidents.values());
  const allResponders = Array.from(store.responders.values());
  const allCenters = Array.from(store.evacuationCenters.values());
  let pendingIds = 0;
  pendingIds += store.pendingRegistrations.size;
  let totalResidents = 0;
  for (const prof of store.userProfiles.values()) {
    if (prof.role === ROLES.RESIDENT) {
      totalResidents++;
      if (prof.id_verification_status === 'PENDING') pendingIds++;
    }
  }

  return res.json({
    total_incidents: allIncidents.length,
    active_incidents: allIncidents.filter((i) => !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(i.status)).length,
    pending_verification: allIncidents.filter((i) => i.status === 'SUBMITTED' || i.status === 'UNDER_REVIEW').length,
    sos_incidents: allIncidents.filter((i) => i.is_sos && !['COMPLETED', 'CANCELLED', 'REJECTED'].includes(i.status)).length,
    available_responders: allResponders.filter((r) => r.availability === 'AVAILABLE').length,
    total_responders: allResponders.length,
    total_residents: totalResidents,
    pending_id_verifications: pendingIds,
    evacuation_occupancy: allCenters.reduce((acc, c) => acc + c.occupancy, 0),
    evacuation_capacity: allCenters.reduce((acc, c) => acc + c.capacity, 0),
  });
});

app.get('/api/reports/incidents/csv/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  const escapeCsv = (val) => {
    const s = val == null ? '' : String(val);
    if (/[",\n\r]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
    return s;
  };
  const headers = [
    'ID',
    'Created At',
    'Reporter',
    'Type',
    'Priority',
    'SOS',
    'Status',
    'Zone',
    'Location',
    'Latitude',
    'Longitude',
    'Assigned Responder',
    'Distance (km)',
    'ETA (min)',
    'Description',
    'Report to Verify (min)',
    'Verify to Dispatch (min)',
    'Dispatch to Arrival (min)',
    'Arrival to Resolution (min)',
    'Total Response (min)',
  ];
  const rows = Array.from(store.incidents.values())
    .sort((a, b) => (a.created_at < b.created_at ? 1 : -1))
    .map((i) =>
      [
        i.id,
        i.created_at,
        i.reporter,
        i.incident_type,
        i.priority,
        i.is_sos ? 'YES' : 'NO',
        i.status,
        i.zone_name,
        i.location,
        i.latitude,
        i.longitude,
        i.assigned_responder_name || '',
        i.distance_km ?? '',
        i.eta_minutes ?? '',
        i.description,
        (() => {
          const durations = calculateResponseDurations(i.timeline, i.created_at);
          return [
            durations.reportToVerifyMinutes ?? '',
            durations.verifyToDispatchMinutes ?? '',
            durations.dispatchToArrivalMinutes ?? '',
            durations.arrivalToResolutionMinutes ?? '',
            durations.totalMinutes ?? '',
          ];
        })(),
      ]
        .flat()
        .map(escapeCsv)
        .join(','),
    );
  const csv = [headers.join(','), ...rows].join('\r\n');
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="bignay-alert-incidents-report.csv"');
  return res.send(csv);
});

// --- Activity Logs (Admin-Only Audit) ---
app.get('/api/activity-logs/', requireRoles(ROLES.ADMINISTRATOR), (_req, res) => {
  return res.json(store.activityLogs);
});

app.get('/api/activity-logs/:pk/', requireRoles(ROLES.ADMINISTRATOR), (req, res) => {
  const item = store.activityLogs.find((log) => log.id === req.params.pk);
  if (!item) return res.status(404).json({ detail: 'Not found.' });
  return res.json(item);
});

app.use('/api', (_req, res) => {
  return res.status(404).json({ detail: 'Not found.' });
});

app.get('/bignay-alert.zip', (_req, res) => {
  const zipPath = path.join(__dirname, 'bignay-alert.zip');
  if (!fs.existsSync(zipPath)) {
    return res.status(404).json({ detail: 'Archive not found.' });
  }
  return res.download(zipPath, 'bignay-alert.zip');
});

if (fs.existsSync(DIST_DIR)) {
  app.use(express.static(DIST_DIR));
  app.get(/^(?!\/api).*/, (_req, res) => {
    res.sendFile(path.join(DIST_DIR, 'index.html'));
  });
} else {
  app.get(/^(?!\/api).*/, (_req, res) => {
    res
      .status(200)
      .send('Bignay Alert server running. Run `npm run build:frontend` to compile the Angular UI.');
  });
}

async function startServer() {
  store = await persistence.loadOrSeed(store);
  server.listen(PORT, HOST, () => {
    console.log(`[Bignay Alert] HTTP + WebSocket server listening on http://${HOST}:${PORT}`);
  });
}

function shutdown(signal) {
  console.log(`[Bignay Alert] ${signal} received; saving state before shutdown.`);
  for (const client of wsClients) client.ws.close(1001, 'Server shutting down');
  server.close(async (error) => {
    if (error) {
      console.error('Failed to close the HTTP server cleanly:', error);
      process.exitCode = 1;
    }
    try {
      await persistence.flushAndClose(store);
    } catch (persistError) {
      console.error('Failed to save Bignay Alert state during shutdown:', persistError);
      process.exitCode = 1;
    }
  });
}

process.once('SIGINT', () => shutdown('SIGINT'));
process.once('SIGTERM', () => shutdown('SIGTERM'));

startServer().catch(async (error) => {
  console.error('Failed to start Bignay Alert with MongoDB persistence:', error);
  process.exitCode = 1;
  await persistence.close();
});
