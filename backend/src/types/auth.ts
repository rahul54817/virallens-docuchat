/** The authenticated user attached to a request. Never includes the password hash. */
export interface AuthUser {
  id: string;
  name: string;
  email: string;
}

/** User fields that are safe to return to the client. */
export interface PublicUser extends AuthUser {
  createdAt: string;
}
