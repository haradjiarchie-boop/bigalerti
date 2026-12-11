import { IncidentType } from '../core/models';

export interface IncidentMarkerConfig {
  label: string;
  symbol: string;
  color: string;
  shape: 'circle' | 'square' | 'diamond' | 'triangle' | 'hexagon';
}

export const INCIDENT_MARKERS: Record<IncidentType, IncidentMarkerConfig> = {
  CRIME: { label: 'Crime', symbol: 'G', color: '#7c3aed', shape: 'diamond' },
  FIRE: { label: 'Fire', symbol: 'F', color: '#dc2626', shape: 'triangle' },
  MEDICAL: { label: 'Medical', symbol: '+', color: '#0ea5e9', shape: 'square' },
  ROAD_ACCIDENT: { label: 'Road accident', symbol: 'A', color: '#ea580c', shape: 'hexagon' },
  FLOOD: { label: 'Flood', symbol: 'W', color: '#2563eb', shape: 'circle' },
  OTHER: { label: 'Other alert', symbol: '!', color: '#475569', shape: 'circle' },
};

export function getIncidentMarker(type: string | null | undefined): IncidentMarkerConfig {
  return INCIDENT_MARKERS[type as IncidentType] || INCIDENT_MARKERS.OTHER;
}
