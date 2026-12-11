import { prisma } from '../../db/prisma.js';
import { Prisma } from '../../generated/prisma/client.js';
import type { PublicUser } from '../../types/auth.js';
import { AppError, conflict } from '../../utils/app-error.js';
import type { LoginInput, SignupInput } from './auth.schemas.js';
import { getDummyHash, hashPassword, verifyPassword } from './password.service.js';

const publicUserSelect = { id: true, name: true, email: true, createdAt: true } as const;

function toPublicUser(user: { id: string; name: string; email: string; createdAt: Date }): PublicUser {
  return { id: user.id, name: user.name, email: user.email, createdAt: user.createdAt.toISOString() };
}

export async function signup(input: SignupInput): Promise<PublicUser> {
  const passwordHash = await hashPassword(input.password);
  try {
    const user = await prisma.user.create({
      data: { name: input.name, email: input.email, passwordHash },
      select: publicUserSelect,
    });
    return toPublicUser(user);
  } catch (err) {
    // Unique violation on email. Relying on the constraint (not a prior lookup) avoids a race
    // where two signups for the same email both pass a "does it exist?" check.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      throw conflict('An account with this email already exists');
    }
    throw err;
  }
}

const invalidCredentials = () =>
  new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');

export async function login(input: LoginInput): Promise<PublicUser> {
  const user = await prisma.user.findUnique({
    where: { email: input.email },
    select: { ...publicUserSelect, passwordHash: true },
  });

  // Always run one bcrypt comparison so unknown emails and wrong passwords take the same time
  // and return the same error.
  const valid = await verifyPassword(input.password, user?.passwordHash ?? (await getDummyHash()));
  if (!user || !valid) throw invalidCredentials();

  return toPublicUser(user);
}

export async function getUserById(userId: string): Promise<PublicUser | null> {
  const user = await prisma.user.findUnique({ where: { id: userId }, select: publicUserSelect });
  return user ? toPublicUser(user) : null;
}
