import { z } from 'zod';

const email = z
  .string()
  .trim()
  .toLowerCase()
  .max(254, 'Email is too long')
  .pipe(z.email('Enter a valid email address'));

// bcrypt only uses the first 72 bytes of a password; longer ones would silently be truncated.
const newPassword = z
  .string()
  .min(8, 'Password must be at least 8 characters')
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password must be at most 72 bytes')
  .refine((value) => /[a-zA-Z]/.test(value) && /\d/.test(value), 'Password must contain a letter and a number');

export const signupSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100, 'Name is too long'),
  email,
  password: newPassword,
});

export const loginSchema = z.object({
  email,
  // No strength rules on login: just bound the size so huge bodies can't reach bcrypt.
  password: z.string().min(1, 'Password is required').max(200),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
