import { z } from 'zod';

const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters long.')
  .max(128, 'Password must not exceed 128 characters.');

const usernameSchema = z
  .string()
  .trim()
  .min(3, 'Username must be at least 3 characters long.')
  .max(30, 'Username must not exceed 30 characters.')
  .regex(
    /^[a-zA-Z0-9_.-]+$/,
    'Username may contain only letters, numbers, underscores, hyphens, and dots.',
  );

export const registerSchema = z
  .object({
    email: z.string().trim().email('Please provide a valid email address.').max(254),
    username: usernameSchema,
    password: passwordSchema,
  })
  .strict();

export const loginSchema = z
  .object({
    identifier: z.string().trim().min(1, 'Email or username is required.').max(254),
    password: z.string().min(1, 'Password is required.').max(128),
  })
  .strict();

export const forgotPasswordSchema = z
  .object({
    email: z.string().trim().email('Please provide a valid email address.').max(254),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    token: z.string().trim().min(16, 'Reset token is invalid.').max(256),
    password: passwordSchema,
  })
  .strict();

export const verifyEmailSchema = z
  .object({
    token: z.string().trim().min(16, 'Verification token is invalid.').max(256),
  })
  .strict();
