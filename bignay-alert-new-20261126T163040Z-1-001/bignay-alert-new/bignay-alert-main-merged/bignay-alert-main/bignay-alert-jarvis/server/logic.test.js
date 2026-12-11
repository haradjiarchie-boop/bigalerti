import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculatePriorityScore,
  calculateResponseDurations,
  isSameDuplicateIncident,
  obfuscateResidentLocation,
  pointInPolygon,
  rankResponders,
} from './logic.js';

test('medical reports score ahead of low-priority reports', () => {
  const now = Date.now();
  const medical = calculatePriorityScore({ incident_type: 'MEDICAL', createdAt: new Date(now - 60000).toISOString(), now });
  const other = calculatePriorityScore({ incident_type: 'OTHER', createdAt: new Date(now - 60000).toISOString(), now });
  assert.ok(medical > other);
});

test('point-in-polygon accepts inside and rejects outside', () => {
  const ring = [[121, 14], [122, 14], [122, 15], [121, 15]];
  assert.equal(pointInPolygon(14.5, 121.5, ring), true);
  assert.equal(pointInPolygon(16, 121.5, ring), false);
});

test('duplicate clustering respects type, distance, and time', () => {
  const candidate = {
    incident_type: 'MEDICAL',
    latitude: 14.746,
    longitude: 121.004,
    created_at: '2026-12-08T10:00:00.000Z',
  };
  const report = {
    incident_type: 'MEDICAL',
    latitude: 14.746,
    longitude: 121.004,
    created_at: '2026-12-08T10:10:00.000Z',
  };
  assert.equal(isSameDuplicateIncident(candidate, report, 100, 15), true);
  assert.equal(isSameDuplicateIncident(candidate, { ...report, incident_type: 'FIRE' }, 100, 15), false);
});

test('responder ranking prefers exact specialization and distance', () => {
  const responders = [
    { id: 'general', specialization: 'GENERAL', latitude: 14.746, longitude: 121.004, availability: 'AVAILABLE' },
    { id: 'medical', specialization: 'MEDICAL', latitude: 14.747, longitude: 121.005, availability: 'AVAILABLE' },
  ];
  const ranked = rankResponders(
    responders,
    { incident_type: 'MEDICAL', latitude: 14.746, longitude: 121.004 },
    { MEDICAL: ['MEDICAL', 'GENERAL'] },
    (lat1, lon1, lat2, lon2) => Math.abs(lat1 - lat2) + Math.abs(lon1 - lon2),
  );
  assert.equal(ranked[0].responder.id, 'medical');
});

test('resident obfuscation never exposes exact coordinates', () => {
  const original = obfuscateResidentLocation(14.746, 121.004, false);
  assert.notEqual(original.latitude, 14.746);
  assert.notEqual(original.longitude, 121.004);
  const own = obfuscateResidentLocation(14.746, 121.004, true);
  assert.equal(own.latitude, 14.746);
  assert.equal(own.longitude, 121.004);
});

test('response duration calculations use timeline timestamps', () => {
  const durations = calculateResponseDurations([
    { status: 'SUBMITTED', timestamp: '2026-12-08T10:00:00.000Z' },
    { status: 'VERIFIED', timestamp: '2026-12-08T10:05:00.000Z' },
    { status: 'ASSIGNED', timestamp: '2026-12-08T10:10:00.000Z' },
    { status: 'ARRIVED', timestamp: '2026-12-08T10:20:00.000Z' },
    { status: 'COMPLETED', timestamp: '2026-12-08T10:30:00.000Z' },
  ], '2026-12-08T10:00:00.000Z');
  assert.equal(durations.reportToVerifyMinutes, 5);
  assert.equal(durations.verifyToDispatchMinutes, 5);
  assert.equal(durations.dispatchToArrivalMinutes, 10);
  assert.equal(durations.arrivalToResolutionMinutes, 10);
  assert.equal(durations.totalMinutes, 30);
});
