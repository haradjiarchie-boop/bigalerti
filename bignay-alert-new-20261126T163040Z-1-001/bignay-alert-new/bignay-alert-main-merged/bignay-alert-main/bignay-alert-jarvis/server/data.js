import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { ZONE_CONFIG } from './zones.js';

export const ROLES = {
  RESIDENT: 'RESIDENT',
  RESPONDER: 'RESPONDER',
  ADMINISTRATOR: 'ADMINISTRATOR',
};

export const INCIDENT_TYPES = ['FIRE', 'MEDICAL', 'CRIME', 'ROAD_ACCIDENT', 'FLOOD', 'OTHER'];

export const INCIDENT_PRIORITIES = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];

export const INCIDENT_STATUSES = [
  'SUBMITTED',
  'UNDER_REVIEW',
  'VERIFIED',
  'REJECTED',
  'ASSIGNED',
  'ACCEPTED',
  'EN_ROUTE',
  'ARRIVED',
  'COMPLETED',
  'CANCELLED',
];

export const RESPONDER_SPECIALIZATIONS = ['MEDICAL', 'FIRE', 'POLICE', 'GENERAL'];
export const RESPONDER_AVAILABILITIES = ['AVAILABLE', 'ASSIGNED', 'RESPONDING', 'OFFLINE'];
export const ANNOUNCEMENT_AUDIENCES = ['ALL', 'RESIDENTS', 'RESPONDERS'];

export const SPECIALIZATION_BY_INCIDENT = {
  FIRE: ['FIRE', 'GENERAL'],
  MEDICAL: ['MEDICAL', 'GENERAL'],
  CRIME: ['POLICE', 'GENERAL'],
  ROAD_ACCIDENT: ['MEDICAL', 'POLICE', 'GENERAL'],
  FLOOD: ['FIRE', 'MEDICAL', 'GENERAL'],
  OTHER: ['GENERAL', 'POLICE', 'MEDICAL', 'FIRE'],
};

export function newId() {
  return crypto.randomBytes(12).toString('hex');
}

export function nowIso(offsetMinutes = 0) {
  return new Date(Date.now() + offsetMinutes * 60_000).toISOString();
}

export function calculateDistanceKm(lat1, lon1, lat2, lon2) {
  if (
    lat1 == null ||
    lon1 == null ||
    lat2 == null ||
    lon2 == null ||
    Number.isNaN(Number(lat1)) ||
    Number.isNaN(Number(lon1)) ||
    Number.isNaN(Number(lat2)) ||
    Number.isNaN(Number(lon2))
  ) {
    return null;
  }
  const toRad = (deg) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(Number(lat2) - Number(lat1));
  const dLon = toRad(Number(lon2) - Number(lon1));
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(Number(lat1))) *
      Math.cos(toRad(Number(lat2))) *
      Math.sin(dLon / 2) ** 2;
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Math.round(R * c * 100) / 100;
}

export function calculateEtaMinutes(distanceKm) {
  if (distanceKm == null) return null;
  // Assume average barangay emergency response speed ~24 km/h (0.4 km/min) + 1 min dispatch overhead
  return Math.max(2, Math.round(distanceKm / 0.4 + 1));
}

export function createSeededStore() {
  const users = new Map();
  const usersByUsername = new Map();
  const userProfiles = new Map();
  const pendingRegistrations = new Map();
  const sessions = new Map();
  const zones = new Map();
  const incidents = new Map();
  const incidentMessages = new Map(); // incidentId -> array of messages
  const responders = new Map();
  const announcements = new Map();
  const notifications = [];
  const hotlines = new Map();
  const evacuationCenters = new Map();
  const safetyCheckIns = [];
  const activityLogs = [];
  const rollCallEvents = new Map();
  const arrivalEvents = new Map();
  const pushSubscriptions = new Map();

  // Seed Geographic Zones (Barangay Bignay, Valenzuela City)
  const seededZones = [
    {
      id: 'zone-1',
      name: 'Purok 1 — Bignay Proper / Barangay Hall',
      code: 'ZN-01',
      description: 'Central civic hub, Barangay Hall, and main Bignay Road corridor.',
      center_lat: 14.7462,
      center_lng: 121.0045,
      radius_meters: 450,
      risk_level: 'LOW',
    },
    {
      id: 'zone-2',
      name: 'Purok 2 — Disiplina Village Bignay',
      code: 'ZN-02',
      description: 'High-density residential housing complex and multi-purpose center.',
      center_lat: 14.7495,
      center_lng: 121.0088,
      radius_meters: 600,
      risk_level: 'MODERATE',
    },
    {
      id: 'zone-3',
      name: 'Purok 3 — Gitna / Tullahan Creek Corridor',
      code: 'ZN-03',
      description: 'Low-lying creekside residential zone monitored for flash floods.',
      center_lat: 14.7428,
      center_lng: 121.0018,
      radius_meters: 500,
      risk_level: 'HIGH',
    },
    {
      id: 'zone-4',
      name: 'Purok 4 — Kaybiga Boundary / Industrial Road',
      code: 'ZN-04',
      description: 'Warehouse and transport route near eastern barangay boundary.',
      center_lat: 14.7440,
      center_lng: 121.0112,
      radius_meters: 550,
      risk_level: 'MODERATE',
    },
    {
      id: 'zone-5',
      name: 'Purok 5 — Sitio Sto. Rosario',
      code: 'ZN-05',
      description: 'Northern residential cluster and hillside access lanes.',
      center_lat: 14.7512,
      center_lng: 121.0010,
      radius_meters: 480,
      risk_level: 'LOW',
    },
  ];
  for (const z of seededZones) {
    const configuredZone = ZONE_CONFIG.find((item) => item.id === z.id);
    zones.set(z.id, {
      ...z,
      geometry: configuredZone
        ? { type: 'Polygon', coordinates: [configuredZone.polygon] }
        : null,
      created_at: nowIso(-1440),
    });
  }

  function addUser({
    id,
    username,
    email,
    password,
    role,
    contact_number,
    address,
    zone_id,
    emergency_contact_name = '',
    emergency_contact_number = '',
    id_verification_status = 'UNSUBMITTED',
    id_front_data = '',
    id_back_data = '',
    id_rejection_reason = '',
    privacy_consent = true,
    is_superuser = false,
  }) {
    const passwordHash = bcrypt.hashSync(password, 8);
    const ts = nowIso(-720);
    const user = {
      id,
      username,
      email,
      passwordHash,
      is_active: true,
      is_superuser,
      created_at: ts,
    };
    const zone = zones.get(zone_id);
    const profile = {
      id: `prof-${id}`,
      user_id: id,
      role,
      contact_number,
      address,
      zone_id: zone_id || 'zone-1',
      zone_name: zone ? zone.name : 'Purok 1 — Bignay Proper / Barangay Hall',
      emergency_contact_name,
      emergency_contact_number,
      id_verification_status,
      id_front_data,
      id_back_data,
      id_rejection_reason,
      privacy_consent,
      privacy_consent_at: privacy_consent ? ts : null,
      data_retention_acknowledged: true,
      location_permission: true,
      notification_permission: true,
      last_safety_status: 'SAFE',
      last_safety_at: nowIso(-90),
      created_at: ts,
      updated_at: ts,
    };
    users.set(id, user);
    usersByUsername.set(username, id);
    userProfiles.set(id, profile);
    return { user, profile };
  }

  // Sample SVG Data URL IDs for realistic ID verification preview
  const sampleFrontSvg =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" rx="10" fill="#f1f5f9" stroke="#94a3b8" stroke-width="2"/><rect x="16" y="16" width="288" height="32" rx="4" fill="#0f172a"/><text x="28" y="37" fill="#ffffff" font-family="sans-serif" font-size="13" font-weight="bold">BARANGAY BIGNAY RESIDENT ID</text><rect x="20" y="64" width="76" height="92" rx="4" fill="#cbd5e1"/><circle cx="58" cy="96" r="18" fill="#64748b"/><path d="M32 146c4-18 48-18 52 0" fill="#64748b"/><text x="112" y="82" fill="#0f172a" font-family="sans-serif" font-size="13" font-weight="bold">REYES, CARLO M.</text><text x="112" y="104" fill="#475569" font-family="sans-serif" font-size="11">Purok 3 — Tullahan Creek</text><text x="112" y="124" fill="#475569" font-family="sans-serif" font-size="11">ID No: BGY-2026-0418</text><text x="112" y="148" fill="#64748b" font-family="monospace" font-size="10">VALID THRU 12/2028</text></svg>`,
    );
  const sampleBackSvg =
    'data:image/svg+xml;utf8,' +
    encodeURIComponent(
      `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="200" viewBox="0 0 320 200"><rect width="320" height="200" rx="10" fill="#f8fafc" stroke="#94a3b8" stroke-width="2"/><rect x="0" y="24" width="320" height="28" fill="#1e293b"/><text x="20" y="78" fill="#334155" font-family="sans-serif" font-size="11" font-weight="bold">EMERGENCY CONTACT: Elena Reyes (0918-441-2201)</text><text x="20" y="102" fill="#475569" font-family="sans-serif" font-size="10">ISSUED BY: Office of the Punong Barangay, Bignay</text><rect x="20" y="126" width="280" height="44" rx="4" fill="#e2e8f0"/><text x="32" y="152" fill="#0f172a" font-family="monospace" font-size="12">|||| ||| |||| ||| ||||| |||| 0418</text></svg>`,
    );

  const adminUser = addUser({
    id: 'user-admin-1',
    username: 'admin',
    email: 'command@bignayalert.ph',
    password: 'Admin123!',
    role: ROLES.ADMINISTRATOR,
    contact_number: '0917-800-0911',
    address: 'Barangay Bignay Hall, Bignay Road, Valenzuela City',
    zone_id: 'zone-1',
    emergency_contact_name: 'Valenzuela C3 Dispatch',
    emergency_contact_number: '(02) 8352-1000',
    id_verification_status: 'VERIFIED',
    is_superuser: true,
  });

  const resident1 = addUser({
    id: 'user-res-1',
    username: 'maria_santos',
    email: 'maria.santos@example.ph',
    password: 'Resident123!',
    role: ROLES.RESIDENT,
    contact_number: '0917-555-0142',
    address: 'Blk 4 Lot 12, Disiplina Village, Bignay',
    zone_id: 'zone-2',
    emergency_contact_name: 'Juan Santos',
    emergency_contact_number: '0917-555-0192',
    id_verification_status: 'VERIFIED',
    id_front_data: sampleFrontSvg,
    id_back_data: sampleBackSvg,
  });

  const resident2 = addUser({
    id: 'user-res-2',
    username: 'carlo_reyes',
    email: 'carlo.reyes@example.ph',
    password: 'Resident123!',
    role: ROLES.RESIDENT,
    contact_number: '0918-441-2209',
    address: '18 Creekside Alley, Sitio Gitna, Bignay',
    zone_id: 'zone-3',
    emergency_contact_name: 'Elena Reyes',
    emergency_contact_number: '0918-441-2201',
    id_verification_status: 'PENDING',
    id_front_data: sampleFrontSvg,
    id_back_data: sampleBackSvg,
  });

  const respUser1 = addUser({
    id: 'user-resp-1',
    username: 'resp_medic',
    email: 'medic1@bignayalert.ph',
    password: 'Responder123!',
    role: ROLES.RESPONDER,
    contact_number: '0917-220-1101',
    address: 'Bignay Health & Rescue Station',
    zone_id: 'zone-1',
    id_verification_status: 'VERIFIED',
  });

  const respUser2 = addUser({
    id: 'user-resp-2',
    username: 'resp_fire',
    email: 'fire1@bignayalert.ph',
    password: 'Responder123!',
    role: ROLES.RESPONDER,
    contact_number: '0917-220-1102',
    address: 'Bignay Fire Sub-Station',
    zone_id: 'zone-4',
    id_verification_status: 'VERIFIED',
  });

  const respUser3 = addUser({
    id: 'user-resp-3',
    username: 'resp_tanod',
    email: 'tanod1@bignayalert.ph',
    password: 'Responder123!',
    role: ROLES.RESPONDER,
    contact_number: '0917-220-1103',
    address: 'Purok 3 Tanod Outpost',
    zone_id: 'zone-3',
    id_verification_status: 'VERIFIED',
  });

  // Seed Responder Profiles with GPS Locations
  const seededResponders = [
    {
      id: 'resp-prof-1',
      user: respUser1.user.id,
      username: respUser1.user.username,
      specialization: 'MEDICAL',
      contact_number: '0917-220-1101',
      availability: 'AVAILABLE',
      assigned_area: 'Purok 1 & 2 — Disiplina Village',
      latitude: 14.7468,
      longitude: 121.0051,
      location_updated_at: nowIso(-4),
      created_at: nowIso(-700),
      updated_at: nowIso(-4),
    },
    {
      id: 'resp-prof-2',
      user: respUser2.user.id,
      username: respUser2.user.username,
      specialization: 'FIRE',
      contact_number: '0917-220-1102',
      availability: 'RESPONDING',
      assigned_area: 'Purok 4 — Industrial & Bignay Proper',
      latitude: 14.7448,
      longitude: 121.0094,
      location_updated_at: nowIso(-2),
      created_at: nowIso(-700),
      updated_at: nowIso(-2),
    },
    {
      id: 'resp-prof-3',
      user: respUser3.user.id,
      username: respUser3.user.username,
      specialization: 'POLICE',
      contact_number: '0917-220-1103',
      availability: 'AVAILABLE',
      assigned_area: 'Purok 3 & 5 — Tullahan Creek & Sto. Rosario',
      latitude: 14.7435,
      longitude: 121.0028,
      location_updated_at: nowIso(-6),
      created_at: nowIso(-700),
      updated_at: nowIso(-6),
    },
  ];
  for (const r of seededResponders) {
    responders.set(r.id, r);
  }

  // Seed Incidents
  const inc1Dist = calculateDistanceKm(14.7448, 121.0094, 14.7441, 121.0110);
  const inc1 = {
    id: 'inc-1001',
    reporter: resident1.user.username,
    reporter_id: resident1.user.id,
    incident_type: 'FIRE',
    priority: 'CRITICAL',
    description: 'Electrical pole sparking near warehouse gate with smoke visible.',
    location: 'Industrial Road cor. Kaybiga St, Purok 4',
    zone_id: 'zone-4',
    zone_name: zones.get('zone-4').name,
    latitude: 14.7441,
    longitude: 121.0110,
    photo_data: '',
    is_sos: true,
    status: 'EN_ROUTE',
    rejection_reason: '',
    cancellation_reason: '',
    assigned_responder_id: 'resp-prof-2',
    assigned_responder_user_id: respUser2.user.id,
    assigned_responder_name: respUser2.user.username,
    assigned_responder_specialization: 'FIRE',
    assigned_responder_contact: '0917-220-1102',
    distance_km: inc1Dist,
    eta_minutes: calculateEtaMinutes(inc1Dist),
    timeline: [
      { status: 'SUBMITTED', actor: resident1.user.username, note: 'One-Tap SOS submitted with GPS coordinates.', timestamp: nowIso(-28) },
      { status: 'VERIFIED', actor: adminUser.user.username, note: 'Verified via CCTV & caller confirmation.', timestamp: nowIso(-24) },
      { status: 'ASSIGNED', actor: adminUser.user.username, note: 'Assigned to resp_fire (nearest qualified Fire unit).', timestamp: nowIso(-22) },
      { status: 'ACCEPTED', actor: respUser2.user.username, note: 'Dispatch accepted by responder.', timestamp: nowIso(-20) },
      { status: 'EN_ROUTE', actor: respUser2.user.username, note: 'Fire response vehicle en route via Bignay Rd.', timestamp: nowIso(-15) },
    ],
    created_at: nowIso(-28),
    updated_at: nowIso(-15),
  };

  const inc2 = {
    id: 'inc-1002',
    reporter: resident2.user.username,
    reporter_id: resident2.user.id,
    incident_type: 'FLOOD',
    priority: 'HIGH',
    description: 'Knee-deep creek overflow approaching ground-floor homes along Sitio Gitna.',
    location: '18 Creekside Alley, Purok 3',
    zone_id: 'zone-3',
    zone_name: zones.get('zone-3').name,
    latitude: 14.7426,
    longitude: 121.0019,
    photo_data: '',
    is_sos: false,
    status: 'VERIFIED',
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
      { status: 'SUBMITTED', actor: resident2.user.username, note: 'Flood level report submitted.', timestamp: nowIso(-18) },
      { status: 'VERIFIED', actor: adminUser.user.username, note: 'Water gauge confirmed at alert level.', timestamp: nowIso(-10) },
    ],
    created_at: nowIso(-18),
    updated_at: nowIso(-10),
  };

  const inc3 = {
    id: 'inc-1003',
    reporter: resident1.user.username,
    reporter_id: resident1.user.id,
    incident_type: 'MEDICAL',
    priority: 'HIGH',
    description: 'Elderly resident experiencing chest tightness and dizziness near Bldg 7.',
    location: 'Building 7, Disiplina Village, Purok 2',
    zone_id: 'zone-2',
    zone_name: zones.get('zone-2').name,
    latitude: 14.7492,
    longitude: 121.0084,
    photo_data: '',
    is_sos: true,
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
      { status: 'SUBMITTED', actor: resident1.user.username, note: 'SOS Medical alert triggered.', timestamp: nowIso(-6) },
    ],
    created_at: nowIso(-6),
    updated_at: nowIso(-6),
  };

  const inc4 = {
    id: 'inc-1004',
    reporter: resident2.user.username,
    reporter_id: resident2.user.id,
    incident_type: 'ROAD_ACCIDENT',
    priority: 'MEDIUM',
    description: 'Minor motorcycle collision near Barangay Hall junction, traffic cleared.',
    location: 'Bignay Road Junction, Purok 1',
    zone_id: 'zone-1',
    zone_name: zones.get('zone-1').name,
    latitude: 14.7460,
    longitude: 121.0042,
    photo_data: '',
    is_sos: false,
    status: 'COMPLETED',
    rejection_reason: '',
    cancellation_reason: '',
    assigned_responder_id: 'resp-prof-1',
    assigned_responder_user_id: respUser1.user.id,
    assigned_responder_name: respUser1.user.username,
    assigned_responder_specialization: 'MEDICAL',
    assigned_responder_contact: '0917-220-1101',
    distance_km: 0.14,
    eta_minutes: 2,
    timeline: [
      { status: 'SUBMITTED', actor: resident2.user.username, note: 'Incident submitted.', timestamp: nowIso(-180) },
      { status: 'VERIFIED', actor: adminUser.user.username, note: 'Verified.', timestamp: nowIso(-176) },
      { status: 'ASSIGNED', actor: adminUser.user.username, note: 'Assigned to resp_medic.', timestamp: nowIso(-175) },
      { status: 'EN_ROUTE', actor: respUser1.user.username, note: 'Unit responding.', timestamp: nowIso(-173) },
      { status: 'ARRIVED', actor: respUser1.user.username, note: 'Arrived on scene.', timestamp: nowIso(-170) },
      { status: 'COMPLETED', actor: respUser1.user.username, note: 'First aid administered, patient stable.', timestamp: nowIso(-150) },
    ],
    created_at: nowIso(-180),
    updated_at: nowIso(-150),
  };

  for (const inc of [inc1, inc2, inc3, inc4]) {
    incidents.set(inc.id, inc);
    incidentMessages.set(inc.id, []);
  }

  incidentMessages.get('inc-1001').push(
    {
      id: newId(),
      incident_id: 'inc-1001',
      sender_id: resident1.user.id,
      sender_username: resident1.user.username,
      sender_role: ROLES.RESIDENT,
      message: 'Smoke is coming from the transformer beside Gate 2.',
      created_at: nowIso(-25),
    },
    {
      id: newId(),
      incident_id: 'inc-1001',
      sender_id: respUser2.user.id,
      sender_username: respUser2.user.username,
      sender_role: ROLES.RESPONDER,
      message: 'Copy. Fire unit is 2 minutes away; keep bystanders 20m back.',
      created_at: nowIso(-14),
    },
  );

  // Seed Announcements (including Zone-Based)
  const seededAnnouncements = [
    {
      id: 'ann-1',
      title: 'Tullahan Creek Water Level Advisory — Purok 3',
      message: 'Continuous rain has raised Tullahan Creek by 0.8m. Purok 3 residents should secure valuables and monitor evacuation advisories.',
      target_audience: 'ALL',
      target_zone_id: 'zone-3',
      target_zone_name: zones.get('zone-3').name,
      is_active: true,
      created_at: nowIso(-45),
      updated_at: nowIso(-45),
      creator: adminUser.user.username,
      creator_id: adminUser.user.id,
    },
    {
      id: 'ann-2',
      title: '24/7 Barangay Bignay Emergency Response Active',
      message: 'Use the One-Tap SOS button for immediate Fire, Medical, Crime, or Flood dispatch across all Puroks.',
      target_audience: 'RESIDENTS',
      target_zone_id: '',
      target_zone_name: 'All Zones',
      is_active: true,
      created_at: nowIso(-120),
      updated_at: nowIso(-120),
      creator: adminUser.user.username,
      creator_id: adminUser.user.id,
    },
    {
      id: 'ann-3',
      title: 'Responder Shift Radio Check & GPS Sync',
      message: 'All on-duty responders must keep live GPS tracking enabled and update availability before leaving station.',
      target_audience: 'RESPONDERS',
      target_zone_id: '',
      target_zone_name: 'All Zones',
      is_active: true,
      created_at: nowIso(-200),
      updated_at: nowIso(-200),
      creator: adminUser.user.username,
      creator_id: adminUser.user.id,
    },
  ];
  for (const a of seededAnnouncements) {
    announcements.set(a.id, a);
  }

  // Seed Notifications
  notifications.push(
    {
      id: newId(),
      recipient_id: adminUser.user.id,
      recipient_username: adminUser.user.username,
      type: 'INCIDENT_NEW',
      title: 'New Critical SOS Incident (inc-1003)',
      message: 'maria_santos reported a HIGH priority MEDICAL SOS in Purok 2 — Disiplina Village.',
      related_incident_id: 'inc-1003',
      zone_id: 'zone-2',
      is_read: false,
      created_at: nowIso(-6),
    },
    {
      id: newId(),
      recipient_id: resident1.user.id,
      recipient_username: resident1.user.username,
      type: 'INCIDENT_STATUS',
      title: 'Responder En Route to Your Fire Report',
      message: 'resp_fire is EN_ROUTE to Industrial Road cor. Kaybiga St (ETA ~2 min).',
      related_incident_id: 'inc-1001',
      zone_id: 'zone-4',
      is_read: false,
      created_at: nowIso(-15),
    },
    {
      id: newId(),
      recipient_id: respUser2.user.id,
      recipient_username: respUser2.user.username,
      type: 'RESPONDER_ASSIGNED',
      title: 'Assigned to Critical Fire Incident',
      message: 'You have been dispatched to Industrial Road cor. Kaybiga St, Purok 4.',
      related_incident_id: 'inc-1001',
      zone_id: 'zone-4',
      is_read: true,
      created_at: nowIso(-22),
    },
    {
      id: newId(),
      recipient_id: resident2.user.id,
      recipient_username: resident2.user.username,
      type: 'ZONE_ALERT',
      title: 'Zone Alert: Purok 3 — Tullahan Creek',
      message: 'Tullahan Creek Water Level Advisory issued for your registered zone.',
      related_incident_id: '',
      zone_id: 'zone-3',
      is_read: false,
      created_at: nowIso(-45),
    },
  );

  // Seed Emergency Hotlines
  const seededHotlines = [
    {
      id: 'hot-1',
      name: 'Barangay Bignay Command & Rescue (BDRRMC)',
      category: 'BARANGAY',
      phone: '(02) 8292-4410',
      mobile: '0917-800-0911',
      description: '24/7 Barangay emergency dispatch, tanod patrol, and rescue desk.',
      is_primary: true,
    },
    {
      id: 'hot-2',
      name: 'Valenzuela City Emergency Operations Center (C3)',
      category: 'CITY_DISPATCH',
      phone: '(02) 8352-1000',
      mobile: '911',
      description: 'City-wide emergency coordination and ambulance dispatch.',
      is_primary: true,
    },
    {
      id: 'hot-3',
      name: 'BFP Valenzuela — Bignay Fire Sub-Station',
      category: 'FIRE',
      phone: '(02) 8292-3519',
      mobile: '0922-855-0117',
      description: 'Fire suppression and hazardous material emergency line.',
      is_primary: false,
    },
    {
      id: 'hot-4',
      name: 'PNP Valenzuela Sub-Station (Bignay Outpost)',
      category: 'POLICE',
      phone: '(02) 8352-4000',
      mobile: '0998-598-5401',
      description: 'Police assistance, crime reporting, and traffic accidents.',
      is_primary: false,
    },
    {
      id: 'hot-5',
      name: 'Valenzuela City Medical Center ER',
      category: 'MEDICAL',
      phone: '(02) 8294-6711',
      mobile: '0917-631-0911',
      description: 'Emergency trauma and urgent hospital triage.',
      is_primary: false,
    },
  ];
  for (const h of seededHotlines) {
    hotlines.set(h.id, h);
  }

  // Seed Evacuation Centers
  const seededEvacCenters = [
    {
      id: 'evac-1',
      name: 'Bignay Elementary School Covered Court',
      address: 'Bignay Road, Purok 1',
      zone_id: 'zone-1',
      zone_name: zones.get('zone-1').name,
      capacity: 450,
      occupancy: 64,
      status: 'OPEN',
      amenities: 'Medical desk, potable water, backup generator',
      contact_person: 'Kag. Ernesto Dela Cruz',
      contact_number: '0917-412-8801',
      latitude: 14.7468,
      longitude: 121.0040,
    },
    {
      id: 'evac-2',
      name: 'Disiplina Village Bignay Multi-Purpose Hall',
      address: 'Phase 2, Disiplina Village, Purok 2',
      zone_id: 'zone-2',
      zone_name: zones.get('zone-2').name,
      capacity: 600,
      occupancy: 112,
      status: 'OPEN',
      amenities: 'Relief staging, child-friendly space, charging station',
      contact_person: 'Sec. Marilou Navarro',
      contact_number: '0917-412-8802',
      latitude: 14.7498,
      longitude: 121.0092,
    },
    {
      id: 'evac-3',
      name: 'Bignay National High School Gymnasium',
      address: 'Gitna Access Road, Purok 3',
      zone_id: 'zone-3',
      zone_name: zones.get('zone-3').name,
      capacity: 500,
      occupancy: 0,
      status: 'STANDBY',
      amenities: 'High-ground shelter, flood rescue boat staging',
      contact_person: 'Principal R. Bautista',
      contact_number: '0917-412-8803',
      latitude: 14.7450,
      longitude: 121.0068,
    },
  ];
  for (const c of seededEvacCenters) {
    evacuationCenters.set(c.id, c);
  }

  // Seed Safety Check-Ins
  safetyCheckIns.push(
    {
      id: newId(),
      user_id: resident1.user.id,
      username: resident1.user.username,
      zone_id: 'zone-2',
      zone_name: zones.get('zone-2').name,
      status: 'SAFE',
      note: 'Family accounted for inside Disiplina Village.',
      latitude: 14.7495,
      longitude: 121.0088,
      created_at: nowIso(-90),
    },
  );

  // Seed Activity Logs
  activityLogs.push(
    {
      id: newId(),
      user: respUser2.user.username,
      user_id: respUser2.user.id,
      action: 'INCIDENT_STATUS_UPDATED',
      description: 'Incident inc-1001 status changed from ACCEPTED to EN_ROUTE.',
      related_record_id: 'inc-1001',
      timestamp: nowIso(-15),
    },
    {
      id: newId(),
      user: adminUser.user.username,
      user_id: adminUser.user.id,
      action: 'RESPONDER_ASSIGNED',
      description: 'Assigned resp_fire to incident inc-1001 (distance 0.19 km, ETA 2 min).',
      related_record_id: 'inc-1001',
      timestamp: nowIso(-22),
    },
    {
      id: newId(),
      user: adminUser.user.username,
      user_id: adminUser.user.id,
      action: 'ANNOUNCEMENT_CREATED',
      description: 'admin created zone alert: Tullahan Creek Water Level Advisory — Purok 3.',
      related_record_id: 'ann-1',
      timestamp: nowIso(-45),
    },
  );

  return {
    users,
    usersByUsername,
    userProfiles,
    pendingRegistrations,
    sessions,
    zones,
    incidents,
    incidentMessages,
    responders,
    announcements,
    notifications,
    hotlines,
    evacuationCenters,
    safetyCheckIns,
    activityLogs,
    rollCallEvents,
    arrivalEvents,
    pushSubscriptions,
  };
}
