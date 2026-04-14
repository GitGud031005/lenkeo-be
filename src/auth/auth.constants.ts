export const JWT_STRATEGY = 'jwt';
export const JWT_REFRESH_STRATEGY = 'jwt-refresh';
export const GOOGLE_STRATEGY = 'google';

export const AUTH_QUEUE = 'auth';
export const RESOLVE_LOCATION_JOB = 'resolve-location';

// Google OAuth state — short-lived Redis code (5 minutes)
export const GOOGLE_STATE_TTL = 300; // seconds
export const GOOGLE_STATE_KEY_PREFIX = 'auth:google-state:';
