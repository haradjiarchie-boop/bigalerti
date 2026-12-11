export type UserRole = 'RESIDENT' | 'RESPONDER' | 'ADMINISTRATOR';
export type IncidentType = 'FIRE' | 'MEDICAL' | 'CRIME' | 'ROAD_ACCIDENT' | 'FLOOD' | 'OTHER';
export type IncidentPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type IncidentStatus =
  | 'SUBMITTED'
  | 'UNDER_REVIEW'
  | 'VERIFIED'
  | 'REJECTED'
  | 'ASSIGNED'
  | 'ACCEPTED'
  | 'EN_ROUTE'
  | 'ARRIVED'
  | 'COMPLETED'
  | 'CANCELLED';

export interface Zone {
  id: string;
  name: string;
  code: string;
  description: string;
  center_lat: number;
  center_lng: number;
  radius_meters: number;
  risk_level: 'LOW' | 'MODERATE' | 'HIGH';
  geometry?: { type: 'Polygon'; coordinates: number[][][] } | null;
}

export interface UserProfile {
  id: string;
  user_id: string;
  username: string;
  email: string;
  is_active: boolean;
  role: UserRole;
  contact_number: string;
  address: string;
  zone_id: string;
  zone_name: string;
  emergency_contact_name: string;
  emergency_contact_number: string;
  id_verification_status: 'UNSUBMITTED' | 'PENDING' | 'VERIFIED' | 'REJECTED';
  id_front_data: string;
  id_back_data: string;
  id_rejection_reason: string;
  privacy_consent: boolean;
  privacy_consent_at: string | null;
  data_retention_acknowledged: boolean;
  location_permission: boolean;
  notification_permission: boolean;
  last_safety_status: string;
  last_safety_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface StaffAccount {
  user_id: string;
  username: string;
  email: string;
  role: 'RESPONDER' | 'ADMINISTRATOR';
  is_active: boolean;
  contact_number: string;
  specialization: string;
  availability: string;
}

export interface RegistrationApplication {
  id: string;
  username: string;
  email: string;
  contact_number: string;
  address: string;
  zone_id: string;
  zone_name: string;
  emergency_contact_name: string;
  emergency_contact_number: string;
  id_front_data: string;
  id_back_data: string;
  created_at: string;
  updated_at: string;
  status: 'PENDING';
}

export interface IncidentTimelineEntry {
  status: string;
  actor: string;
  note: string;
  timestamp: string;
}

export interface Incident {
  id: string;
  reporter: string;
  reporter_id: string;
  incident_type: IncidentType;
  priority: IncidentPriority;
  description: string;
  location: string;
  zone_id: string;
  zone_name: string;
  latitude: number | null;
  longitude: number | null;
  photo_data: string;
  is_sos: boolean;
  status: IncidentStatus;
  rejection_reason: string;
  cancellation_reason: string;
  assigned_responder_id: string | null;
  assigned_responder_user_id: string | null;
  assigned_responder_name: string | null;
  assigned_responder_specialization: string | null;
  assigned_responder_contact: string | null;
  distance_km: number | null;
  eta_minutes: number | null;
  timeline: IncidentTimelineEntry[];
  created_at: string;
  updated_at: string;
  severity?: number;
  is_public?: boolean;
  client_id?: string;
  duplicateOf?: string | null;
  reportCount?: number;
  priority_score?: number;
  pinned?: boolean;
  escalated?: boolean;
}

export interface IncidentMessage {
  id: string;
  incident_id: string;
  sender_id: string;
  sender_username: string;
  sender_role: UserRole;
  message: string;
  created_at: string;
}

export interface ResponderProfile {
  id: string;
  user: string;
  username: string;
  specialization: 'MEDICAL' | 'FIRE' | 'POLICE' | 'GENERAL';
  contact_number: string;
  availability: 'AVAILABLE' | 'ASSIGNED' | 'RESPONDING' | 'OFFLINE';
  assigned_area: string;
  latitude: number;
  longitude: number;
  location_updated_at: string;
  distance_km?: number | null;
  eta_minutes?: number | null;
  is_qualified?: boolean;
}

export interface Announcement {
  id: string;
  title: string;
  message: string;
  target_audience: 'ALL' | 'RESIDENTS' | 'RESPONDERS';
  target_zone_id: string;
  target_zone_name: string;
  is_active: boolean;
  created_at: string;
  updated_at: string;
  creator: string | null;
}

export interface AppNotification {
  id: string;
  recipient_id: string;
  recipient_username: string;
  type: string;
  title: string;
  message: string;
  related_incident_id: string;
  zone_id: string;
  is_read: boolean;
  created_at: string;
}

export interface Hotline {
  id: string;
  name: string;
  category: string;
  phone: string;
  mobile: string;
  description: string;
  is_primary: boolean;
}

export interface EvacuationCenter {
  id: string;
  name: string;
  address: string;
  zone_id: string;
  zone_name: string;
  capacity: number;
  occupancy: number;
  status: 'OPEN' | 'STANDBY' | 'FULL' | 'CLOSED';
  amenities: string;
  contact_person: string;
  contact_number: string;
  latitude: number;
  longitude: number;
}

export interface SafetyCheckIn {
  id: string;
  user_id: string;
  username: string;
  zone_id: string;
  zone_name: string;
  status: 'SAFE' | 'NEEDS_ASSISTANCE';
  note: string;
  latitude: number | null;
  longitude: number | null;
  created_at: string;
}

export interface ActivityLog {
  id: string;
  user: string | null;
  user_id: string | null;
  action: string;
  description: string;
  related_record_id: string;
  timestamp: string;
}

export interface DashboardStats {
  total_incidents: number;
  active_incidents: number;
  pending_verification: number;
  sos_incidents: number;
  available_responders: number;
  total_responders: number;
  total_residents: number;
  pending_id_verifications: number;
  evacuation_occupancy: number;
  evacuation_capacity: number;
}

export interface RollCallSummary {
  zone_id: string;
  zone_name: string;
  event_ids: string[];
  total_verified_residents: number;
  safe: number;
  needs_assistance: number;
  unaccounted: number;
  accounted: number;
  accounted_percentage: number;
  unaccounted_residents: Array<{ user_id: string; username: string; zone_id: string }>;
}

export interface ResponseTimeMetric {
  avg: number | null;
  median: number | null;
  count: number;
}

export interface ResponseTimeAnalytics {
  zone_id: string;
  zone_name: string;
  incident_type: string;
  report_to_verify: ResponseTimeMetric;
  verify_to_dispatch: ResponseTimeMetric;
  dispatch_to_arrival: ResponseTimeMetric;
  arrival_to_resolution: ResponseTimeMetric;
  total: ResponseTimeMetric;
}
