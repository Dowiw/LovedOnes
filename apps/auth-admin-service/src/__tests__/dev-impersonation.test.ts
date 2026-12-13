import { describe, expect, it } from 'vitest';
import { createTokenService } from '@loved-ones/shared/auth';
import {
  AccountRecord,
  AuthGroupModule,
  AuthGroupStore,
  AuthGroupTxStore,
  SessionStore,
} from '../domain/auth-group-module.js';
import { isDevImpersonationActive } from '../index.js';

function createMinimalStore(initial: AccountRecord[]): AuthGroupStore {
  const map = new Map(initial.map((a) => [a.id, a]));
  const tx: AuthGroupTxStore = {
    async findAccountByEmail(email) {
      for (const acc of map.values()) {
        if (acc.email.toLowerCase() === email.toLowerCase()) return acc;
      }
      return null;
    },
    async findAccountByUsername(username) {
      for (const acc of map.values()) {
        if (acc.username.toLowerCase() === username.toLowerCase()) return acc;
      }
      return null;
    },
    async countAccounts() {
      return map.size;
    },
    async createAccount() {
      throw new Error('unused');
    },
    async createGroup() {
      throw new Error('unused');
    },
    async createMembership() {
      throw new Error('unused');
    },
    async findInviteByToken() {
      return null;
    },
    async incrementInviteUseIfAvailable() {
      return false;
    },
  };

  return {
    ...tx,
    async withTransaction(fn) {
      return fn(tx);
    },
    async findAccountById(id) {
      return map.get(id) ?? null;
    },
    async listAccountMemberships() {
      return [];
    },
    async listGroupsWithMembers() {
      return [];
    },
    async findGroupWithMembers() {
      return null;
    },
    async findMembership() {
      return null;
    },
    async updateMembershipPrivacy() {},
    async updateMembershipRole() {},
    async removeMembership() {},
    async createInvite() {
      throw new Error('unused');
    },
    async listInvites() {
      return [];
    },
  };
}

describe('dev impersonation gating and session issuance', () => {
  it('hard-disables dev impersonation in production or when env flag is false', () => {
    expect(isDevImpersonationActive({ allowDevImpersonation: true, nodeEnv: 'production' })).toBe(
      false,
    );
    expect(isDevImpersonationActive({ allowDevImpersonation: false, nodeEnv: 'development' })).toBe(
      false,
    );
    expect(isDevImpersonationActive({ nodeEnv: 'development' })).toBe(false);
    expect(
      isDevImpersonationActive({ allowDevImpersonation: true, nodeEnv: 'development' }),
    ).toBe(true);
  });

  it('issues real verifiable tokens and persists Redis session for impersonated target user', async () => {
    const aliceId = '11111111-1111-4111-8111-111111111111';
    const alice: AccountRecord = {
      id: aliceId,
      email: 'alice@demo.lovedones.local',
      username: 'alice',
      passwordHash: 'argon2id$dummy',
      role: 'USER',
      avatarUrl: null,
      recoveryEmail: null,
      recoveryEmailVerified: false,
      createdAt: new Date(),
    };
    const tokenService = createTokenService({
      jwtSecret: 'test-jwt-secret-key-minimum-32-chars!!',
      jwtRefreshSecret: 'test-jwt-refresh-key-minimum-32-chars!!',
    });
    const savedSessions: string[] = [];
    const sessionStore: SessionStore = {
      async saveSession(account) {
        savedSessions.push(account.id);
      },
    };
    const module = new AuthGroupModule({
      store: createMinimalStore([alice]),
      sessionStore,
      tokenService,
    });

    await expect(module.impersonateByUserId({ userId: 'not-a-uuid' })).rejects.toMatchObject({
      statusCode: 400,
    });
    await expect(
      module.impersonateByUserId({ userId: '22222222-2222-4222-8222-222222222222' }),
    ).rejects.toMatchObject({ statusCode: 404 });

    const res = await module.impersonateByUserId({ userId: aliceId });
    expect(res.user.id).toBe(aliceId);
    expect(res.user.username).toBe('alice');
    expect(res.user.role).toBe('USER');
    expect(savedSessions).toEqual([aliceId]);

    const verified = await tokenService.verifyAccessToken(res.accessToken);
    expect(verified.id).toBe(aliceId);
    expect(verified.role).toBe('USER');
  });
});
