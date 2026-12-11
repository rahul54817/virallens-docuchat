import { z } from "zod";

// Mirrors backend/src/modules/auth/auth.schemas.ts. The backend is the authority; these rules only
// give instant feedback before a request is sent.

const email = z.string().trim().min(1, "Email is required").pipe(z.email("Enter a valid email address"));

export const loginFormSchema = z.object({
  email,
  password: z.string().min(1, "Password is required"),
});

export const signupFormSchema = z
  .object({
    name: z.string().trim().min(1, "Name is required").max(100, "Name is too long"),
    email,
    password: z
      .string()
      .min(8, "At least 8 characters")
      .refine((v) => new TextEncoder().encode(v).length <= 72, "At most 72 bytes")
      .refine((v) => /[a-zA-Z]/.test(v) && /\d/.test(v), "Include a letter and a number"),
    confirmPassword: z.string().min(1, "Confirm your password"),
  })
  .refine((data) => data.password === data.confirmPassword, {
    path: ["confirmPassword"],
    message: "Passwords don't match",
  });

export type LoginFormValues = z.infer<typeof loginFormSchema>;
export type SignupFormValues = z.infer<typeof signupFormSchema>;
