import { isAdminRole } from './app-role-access';
import { getIncidentMarker } from './shared/incident-marker.config';

describe('admin role selection', () => {
  it('identifies only administrator accounts for the web dashboard', () => {
    expect(isAdminRole('ADMINISTRATOR')).toBe(true);
    expect(isAdminRole('RESIDENT')).toBe(false);
    expect(isAdminRole('RESPONDER')).toBe(false);
    expect(isAdminRole(undefined)).toBe(false);
  });

  describe('incident marker mapping', () => {
    it('uses OTHER for unknown incident types', () => {
      expect(getIncidentMarker('UNKNOWN').label).toBe('Other alert');
    });

    it('maps all known incident types to distinct markers', () => {
      expect(getIncidentMarker('FIRE').symbol).not.toBe(getIncidentMarker('MEDICAL').symbol);
      expect(getIncidentMarker('MEDICAL').symbol).toBe('+');
    });
  });
});
