/**
 * Normalizes Côte d'Ivoire phone numbers to E.164 (+225XXXXXXXXXX)
 * while remaining permissive for international E.164 numbers.
 */
export function normalizePhoneNumber(raw: string): string {
  const digitsOnly = raw.replace(/[^\d+]/g, '');
  if (digitsOnly.startsWith('+')) {
    const cleanDigits = digitsOnly.slice(1).replace(/\D/g, '');
    return `+${cleanDigits}`;
  }
  const cleanDigits = digitsOnly.replace(/\D/g, '');
  if (cleanDigits.startsWith('00225')) {
    return `+${cleanDigits.slice(2)}`;
  }
  if (cleanDigits.startsWith('225') && cleanDigits.length >= 11) {
    return `+${cleanDigits}`;
  }
  if (cleanDigits.length === 10) {
    return `+225${cleanDigits}`;
  }
  return `+225${cleanDigits}`;
}

/**
 * Haversine distance in kilometers between two GPS points.
 */
export function calculateDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number,
): number {
  const R = 6371; // Earth radius in km
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);

  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) *
      Math.cos(toRad(lat2)) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);

  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  // Road factor 1.25x for realistic urban motorcycle routing
  return Number((R * c * 1.25).toFixed(2));
}

/**
 * Rounds XOF price to the nearest 100 FCFA (required by Jèko amountCents & street cash change).
 */
export function roundToHundredXOF(amount: number): number {
  return Math.max(100, Math.round(amount / 100) * 100);
}
