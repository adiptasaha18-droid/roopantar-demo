import crypto from 'node:crypto';
import { promisify } from 'node:util';
import type { DatabaseModels, SessionRecord, UserRecord } from './models.js';
import {
  loginInputSchema,
  registerInputSchema,
  type LoginInput,
  type RegisterInput,
} from '../../../../packages/contracts/src/auth.js';

const scryptAsync = promisify(crypto.scrypt);
const SESSION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
const DUMMY_HASH = 'scrypt$00000000000000000000000000000000$' + '0'.repeat(128);

export class AuthError extends Error {
  constructor(
    public readonly code: 'EMAIL_TAKEN' | 'INVALID_CREDENTIALS' | 'UNAUTHORIZED',
    message: string,
  ) {
    super(message);
    this.name = 'AuthError';
  }
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  language: 'en' | 'bn' | 'hi';
  createdAt?: Date;
}

export interface AuthResult {
  user: PublicUser;
  token: string;
  expiresAt: Date;
  scope: 'web' | 'extension';
}

export async function hashPassword(password: string): Promise<string> {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

export async function verifyPassword(password: string, stored: string): Promise<boolean> {
  const parts = stored.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hashHex] = parts;
  const expected = Buffer.from(hashHex, 'hex');
  const derived = (await scryptAsync(password, salt, expected.length)) as Buffer;
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export function generateSessionToken(): string {
  return crypto.randomBytes(32).toString('hex');
}

export function hashSessionToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

function toPublicUser(doc: UserRecord & { _id: unknown; createdAt?: Date }): PublicUser {
  return {
    id: String(doc._id),
    name: doc.name,
    email: doc.email,
    language: doc.language,
    ...(doc.createdAt ? { createdAt: doc.createdAt } : {}),
  };
}

export class AuthService {
  constructor(private readonly models: DatabaseModels) {}

  async register(rawInput: RegisterInput): Promise<AuthResult> {
    const input = registerInputSchema.parse(rawInput);
    const existing = await this.models.User.exists({ email: input.email });
    if (existing) {
      throw new AuthError('EMAIL_TAKEN', 'An account with this email already exists.');
    }

    const passwordHash = await hashPassword(input.password);
    let user;
    try {
      user = await this.models.User.create({
        name: input.name,
        email: input.email,
        passwordHash,
        language: input.language,
      });
    } catch (err: unknown) {
      if (typeof err === 'object' && err !== null && 'code' in err && (err as { code?: number }).code === 11000) {
        throw new AuthError('EMAIL_TAKEN', 'An account with this email already exists.');
      }
      throw err;
    }

    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.models.Session.create({
      owner: user._id,
      tokenHash: hashSessionToken(token),
      scope: input.scope,
      expiresAt,
      revokedAt: null,
    });

    return {
      user: toPublicUser(user),
      token,
      expiresAt,
      scope: input.scope,
    };
  }

  async login(rawInput: LoginInput): Promise<AuthResult> {
    const input = loginInputSchema.parse(rawInput);
    const user = await this.models.User.findOne({ email: input.email }).select('+passwordHash');

    const storedHash = user?.passwordHash ?? DUMMY_HASH;
    const valid = await verifyPassword(input.password, storedHash);
    if (!user || !valid) {
      throw new AuthError('INVALID_CREDENTIALS', 'Invalid email or password.');
    }

    const token = generateSessionToken();
    const expiresAt = new Date(Date.now() + SESSION_TTL_MS);
    await this.models.Session.create({
      owner: user._id,
      tokenHash: hashSessionToken(token),
      scope: input.scope,
      expiresAt,
      revokedAt: null,
    });

    return {
      user: toPublicUser(user),
      token,
      expiresAt,
      scope: input.scope,
    };
  }

  async authenticate(rawToken: string): Promise<{ user: PublicUser; session: Pick<SessionRecord, 'scope' | 'expiresAt'> } | null> {
    if (!rawToken || rawToken.length < 16 || rawToken.length > 256) return null;
    const tokenHash = hashSessionToken(rawToken);
    const now = new Date();
    const session = await this.models.Session.findOne({
      tokenHash,
      revokedAt: null,
      expiresAt: { $gt: now },
    });
    if (!session) return null;

    const user = await this.models.User.findById(session.owner);
    if (!user) return null;

    return {
      user: toPublicUser(user),
      session: { scope: session.scope, expiresAt: session.expiresAt },
    };
  }

  async logout(rawToken: string): Promise<void> {
    const tokenHash = hashSessionToken(rawToken);
    await this.models.Session.updateOne(
      { tokenHash, revokedAt: null },
      { $set: { revokedAt: new Date() } },
    );
  }
}
