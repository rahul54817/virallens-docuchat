import { ApiError, apiFetch } from "@/lib/api-client";
import type { User } from "@/types/api";

export interface SignupPayload {
  name: string;
  email: string;
  password: string;
}

export interface LoginPayload {
  email: string;
  password: string;
}

export async function signup(payload: SignupPayload): Promise<User> {
  const { user } = await apiFetch<{ user: User }>("/auth/signup", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return user;
}

export async function login(payload: LoginPayload): Promise<User> {
  const { user } = await apiFetch<{ user: User }>("/auth/login", {
    method: "POST",
    body: JSON.stringify(payload),
  });
  return user;
}

export async function logout(): Promise<void> {
  await apiFetch<{ loggedOut: true }>("/auth/logout", { method: "POST" });
}

/** The signed-in user, or null when there is no valid session. */
export async function getCurrentUser(): Promise<User | null> {
  try {
    const { user } = await apiFetch<{ user: User }>("/auth/me");
    return user;
  } catch (err) {
    if (err instanceof ApiError && err.status === 401) return null;
    throw err;
  }
}
