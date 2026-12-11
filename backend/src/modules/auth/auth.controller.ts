import type { RequestHandler } from 'express';
import { getAuthUser } from '../../middleware/require-auth.js';
import { notFound } from '../../utils/app-error.js';
import { loginSchema, signupSchema } from './auth.schemas.js';
import * as authService from './auth.service.js';
import { clearSessionCookie, setSessionCookie } from './session-cookie.js';
import { signSessionToken } from './token.service.js';

export const signup: RequestHandler = async (req, res) => {
  const input = signupSchema.parse(req.body);
  const user = await authService.signup(input);
  setSessionCookie(res, signSessionToken(user.id));
  res.status(201).json({ data: { user } });
};

export const login: RequestHandler = async (req, res) => {
  const input = loginSchema.parse(req.body);
  const user = await authService.login(input);
  setSessionCookie(res, signSessionToken(user.id));
  res.json({ data: { user } });
};

export const logout: RequestHandler = (_req, res) => {
  clearSessionCookie(res);
  res.json({ data: { loggedOut: true } });
};

export const me: RequestHandler = async (req, res) => {
  const user = await authService.getUserById(getAuthUser(req).id);
  if (!user) throw notFound('User not found');
  res.json({ data: { user } });
};
