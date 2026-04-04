export interface JwtPayload {
  /** User ID */
  sub: string;
  email: string | null;
}
