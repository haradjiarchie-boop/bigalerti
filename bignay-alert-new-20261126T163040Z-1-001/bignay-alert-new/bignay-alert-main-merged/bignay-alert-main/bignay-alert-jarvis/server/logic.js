export const TYPE_WEIGHTS = {
  MEDICAL: 100,
  FIRE: 95,
  CRIME: 80,
  ROAD_ACCIDENT: 75,
  FLOOD: 70,
  OTHER: 45,
};

export function haversineDistanceKm(lat1, lon1, lat2, lon2) {
  const values = [lat1, lon1, lat2, lon2].map(Number);
  if (values.some((value) => !Number.isFinite(value))) return null;
  const [aLat, aLon, bLat, bLon] = values;
  const toRad = (degrees) => (degrees * Math.PI) / 180;
  const earthRadiusKm = 6371;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calculatePriorityScore({
  incident_type,
  severity = 0,
  reportCount = 1,
  createdAt,
  now = Date.now(),
  pinned = false,
  escalated = false,
}) {
  const typeWeight = TYPE_WEIGHTS[String(incident_type).toUpperCase()] || TYPE_WEIGHTS.OTHER;
  const severityWeight = Math.max(0, Math.min(5, Number(severity) || 0)) * 8;
  const duplicateWeight = Math.max(0, (Number(reportCount) || 1) - 1) * 12;
  const ageMinutes = createdAt ? Math.max(0, (now - new Date(createdAt).getTime()) / 60000) : 0;
  const agingWeight = Math.min(100, ageMinutes * 0.5);
  return (
    typeWeight +
    severityWeight +
    duplicateWeight +
    agingWeight +
    (pinned ? 1000 : 0) +
    (escalated ? 500 : 0)
  );
}

export function rankResponders(responders, incident, specializationMap, distanceFn) {
  return responders
    .filter((responder) => responder.availability !== 'OFFLINE')
    .map((responder) => {
      const distanceKm = distanceFn(
        responder.latitude,
        responder.longitude,
        incident.latitude,
        incident.longitude,
      );
      const preferred = specializationMap[String(incident.incident_type).toUpperCase()] || ['GENERAL'];
      const exactMatch = preferred[0] === responder.specialization;
      const fallbackMatch =
        responder.specialization === 'GENERAL' &&
        preferred.some((specialization) => specialization === 'GENERAL');
      const qualified = preferred.includes(responder.specialization);
      return {
        responder,
        distanceKm,
        matchRank: exactMatch ? 0 : qualified ? 1 : fallbackMatch ? 2 : 3,
        matchReason: exactMatch
          ? `Exact ${responder.specialization} specialization`
          : qualified
            ? `Qualified ${responder.specialization} specialization`
            : responder.specialization === 'GENERAL'
              ? 'General responder fallback'
              : 'Outside listed specialization',
      };
    })
    .sort((a, b) => {
      if (a.matchRank !== b.matchRank) return a.matchRank - b.matchRank;
      if (a.responder.availability === 'AVAILABLE' && b.responder.availability !== 'AVAILABLE') return -1;
      if (a.responder.availability !== 'AVAILABLE' && b.responder.availability === 'AVAILABLE') return 1;
      return (a.distanceKm ?? Number.MAX_SAFE_INTEGER) - (b.distanceKm ?? Number.MAX_SAFE_INTEGER);
    });
}

export function pointInPolygon(latitude, longitude, polygon) {
  if (!Array.isArray(polygon) || polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const [xi, yi] = polygon[i];
    const [xj, yj] = polygon[j];
    const intersects =
      yi > latitude !== yj > latitude &&
      longitude < ((xj - xi) * (latitude - yi)) / (yj - yi) + xi;
    if (intersects) inside = !inside;
  }
  return inside;
}

export function isSameDuplicateIncident(candidate, incident, radiusMeters = 100, windowMinutes = 15) {
  if (candidate.incident_type !== incident.incident_type) return false;
  if (candidate.duplicateOf || incident.duplicateOf) return false;
  const distanceKm = haversineDistanceKm(
    candidate.latitude,
    candidate.longitude,
    incident.latitude,
    incident.longitude,
  );
  if (distanceKm == null || distanceKm * 1000 > radiusMeters) return false;
  const ageMinutes =
    (new Date(candidate.created_at).getTime() - new Date(incident.created_at).getTime()) / 60000;
  return Math.abs(ageMinutes) <= windowMinutes;
}

export function obfuscateResidentLocation(latitude, longitude, ownReport = false) {
  const lat = Number(latitude);
  const lon = Number(longitude);
  if (ownReport || !Number.isFinite(lat) || !Number.isFinite(lon)) {
    return { latitude: ownReport ? lat : null, longitude: ownReport ? lon : null };
  }
  const seed = Math.abs(Math.round((lat * 100000 + lon * 100000) % 99991));
  const latOffset = (((seed % 101) - 50) / 111000);
  const lonOffset = ((((Math.floor(seed / 101) % 101) - 50) / 111000));
  return {
    latitude: Math.round((lat + latOffset) * 100000) / 100000,
    longitude: Math.round((lon + lonOffset) * 100000) / 100000,
  };
}

export function calculateResponseDurations(timeline, createdAt) {
  const findAt = (status) =>
    timeline?.find((entry) => String(entry.status).toUpperCase() === status)?.timestamp || null;
  const submitted = findAt('SUBMITTED') || createdAt;
  const verified = findAt('VERIFIED');
  const dispatched = findAt('ASSIGNED') || findAt('DISPATCHED');
  const arrived = findAt('ARRIVED');
  const resolved = findAt('COMPLETED') || findAt('RESOLVED');
  const minutesBetween = (start, end) =>
    start && end ? Math.max(0, (new Date(end).getTime() - new Date(start).getTime()) / 60000) : null;
  return {
    reportToVerifyMinutes: minutesBetween(submitted, verified),
    verifyToDispatchMinutes: minutesBetween(verified, dispatched),
    dispatchToArrivalMinutes: minutesBetween(dispatched, arrived),
    arrivalToResolutionMinutes: minutesBetween(arrived, resolved),
    totalMinutes: minutesBetween(submitted, resolved),
  };
}
