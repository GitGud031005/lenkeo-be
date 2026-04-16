export const JWT_STRATEGY = 'jwt';
export const JWT_REFRESH_STRATEGY = 'jwt-refresh';
export const GOOGLE_STRATEGY = 'google';

export const AUTH_QUEUE = 'auth';
export const RESOLVE_LOCATION_JOB = 'resolve-location';

// Google OAuth state — short-lived Redis code (5 minutes)
export const GOOGLE_STATE_TTL = 300; // seconds
export const GOOGLE_STATE_KEY_PREFIX = 'auth:google-state:';

// Avatar file upload constraints
export const MAX_AVATAR_FILE_SIZE = 10_000_000; // 10 MB
export const ACCEPTED_AVATAR_TYPES = [
  'image/jpeg',
  'image/jpg',
  'image/png',
  'image/webp',
  'image/svg',
] as const;
// Regex used by FileTypeValidator (also accepts image/svg+xml — standard SVG MIME)
export const ACCEPTED_AVATAR_TYPES_REGEX =
  /^image\/(jpeg|jpg|png|webp|svg(\+xml)?)$/;
