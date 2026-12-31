import fs from 'node:fs';
import path from 'node:path';
import { Redis } from 'ioredis';
import pg from 'pg';
import { getDatabaseTelemetry } from '@loved-ones/db';
import { GroupRole, PrivacyMode, SystemRole } from '@loved-ones/shared';
import { LOGS_RING_KEY } from '@loved-ones/shared/logger';
import {
  getRedisTelemetrySnapshot,
  getUserTelemetryFromRedis,
  listAdminNotices,
  listClusterNodeTelemetry,
  REMOVED_USER_PREFIX,
  SESSION_USER_PREFIX,
  SOCKETS_USER_PREFIX,
  TELEMETRY_USER_PREFIX,
  OVERLAND_PENDING_SET_PREFIX,
  TRACKER_JTI_USER_PREFIX,
  USER_ACCOUNT_REMOVED_CHANNEL,
  USER_PRIVACY_UPDATED_CHANNEL,
  USER_PROFILE_UPDATED_CHANNEL,
} from '@loved-ones/shared/telemetry';
import {
  AccountRecord,
  AuthGroupStore,
  AuthGroupTxStore,
  EmailChallengeRecord,
  GroupMemberEntry,
  GroupSummaryRecord,
  GroupWithMembers,
  InviteRecord,
  MembershipSummaryRecord,
  PublicAccountRecord,
  SessionStore,
} from '../domain/auth-group-module.js';
import { TelemetryQueryStore } from '../domain/telemetry-query-module.js';

interface PgUserRow {
  id: string;
  email: string;
  username: string;
  password_hash: string;
  role: SystemRole;
  avatar_url: string | null;
  halo_color: string | null;
  fuzz_circle_color: string | null;
  recovery_email: string | null;
  recovery_email_verified: boolean;
  created_at: Date;
}

interface PgInviteRow {
  token: string;
  group_id: string;
  group_name: string;
  assigned_role: GroupRole;
  max_uses: number;
  uses: number;
  expires_at: Date;
}

const REGISTRATION_ADVISORY_LOCK_KEY = 948271;
const USER_SELECT_COLUMNS =
  'id, email, username, role, avatar_url, halo_color, fuzz_circle_color, recovery_email, recovery_email_verified, created_at';
const USER_AUTH_SELECT_COLUMNS =
  'id, email, username, password_hash, role, avatar_url, halo_color, fuzz_circle_color, recovery_email, recovery_email_verified, created_at';

function mapPublicAccount(row: Omit<PgUserRow, 'password_hash'>): PublicAccountRecord {
  return {
    id: row.id,
    email: row.email,
    username: row.username,
    role: row.role,
    avatarUrl: row.avatar_url ?? null,
    haloColor: row.halo_color ?? null,
    fuzzCircleColor: row.fuzz_circle_color ?? null,
    recoveryEmail: row.recovery_email ?? null,
    recoveryEmailVerified: Boolean(row.recovery_email_verified),
    createdAt: row.created_at,
  };
}

function mapAccount(row: PgUserRow): AccountRecord {
  return {
    ...mapPublicAccount(row),
    passwordHash: row.password_hash,
  };
}

function mapInvite(row: PgInviteRow): InviteRecord {
  return {
    token: row.token,
    groupId: row.group_id,
    groupName: row.group_name,
    assignedRole: row.assigned_role,
    maxUses: row.max_uses,
    uses: row.uses,
    expiresAt: row.expires_at,
  };
}

function createTxStore(client: pg.PoolClient): AuthGroupTxStore {
  return {
    async findAccountByEmail(email: string): Promise<AccountRecord | null> {
      const res = await client.query<PgUserRow>(
        `SELECT ${USER_AUTH_SELECT_COLUMNS} FROM users WHERE LOWER(email) = LOWER($1)`,
        [email],
      );
      return res.rows[0] ? mapAccount(res.rows[0]) : null;
    },

    async findAccountByUsername(username: string): Promise<AccountRecord | null> {
      const res = await client.query<PgUserRow>(
        `SELECT ${USER_AUTH_SELECT_COLUMNS} FROM users WHERE LOWER(username) = LOWER($1)`,
        [username],
      );
      return res.rows[0] ? mapAccount(res.rows[0]) : null;
    },

    async countAccounts(): Promise<number> {
      const res = await client.query<{ cnt: number }>('SELECT COUNT(*)::int AS cnt FROM users');
      return res.rows[0]?.cnt ?? 0;
    },

    async insertAccount(input): Promise<PublicAccountRecord> {
      const res = await client.query<Omit<PgUserRow, 'password_hash'>>(
        `INSERT INTO users (email, username, password_hash, role)
         VALUES ($1, $2, $3, $4)
         RETURNING ${USER_SELECT_COLUMNS}`,
        [input.email, input.username, input.passwordHash, input.role],
      );
      return mapPublicAccount(res.rows[0]);
    },

    async findInviteForUpdate(token: string): Promise<InviteRecord | null> {
      const res = await client.query<PgInviteRow>(
        `SELECT gi.token, gi.group_id, g.name AS group_name, gi.assigned_role,
                gi.max_uses, gi.uses, gi.expires_at
         FROM group_invites gi
         JOIN groups g ON g.id = gi.group_id
         WHERE gi.token = $1
         FOR UPDATE OF gi`,
        [token],
      );
      return res.rows[0] ? mapInvite(res.rows[0]) : null;
    },

    async findMembership(userId: string, groupId: string) {
      const res = await client.query<{ role: GroupRole; privacy: PrivacyMode }>(
        'SELECT role, privacy FROM group_memberships WHERE user_id = $1 AND group_id = $2',
        [userId, groupId],
      );
      return res.rows[0] ?? null;
    },

    async insertMembership(input): Promise<void> {
      await client.query(
        `INSERT INTO group_memberships (user_id, group_id, role, privacy)
         VALUES ($1, $2, $3, $4)`,
        [input.userId, input.groupId, input.role, input.privacy],
      );
    },

    async incrementInviteUses(token: string): Promise<void> {
      await client.query('UPDATE group_invites SET uses = uses + 1 WHERE token = $1', [token]);
    },

    async insertGroup(name: string, createdBy: string): Promise<GroupSummaryRecord> {
      const res = await client.query<{ id: string; name: string; created_at: Date }>(
        'INSERT INTO groups (name, created_by) VALUES ($1, $2) RETURNING id, name, created_at',
        [name, createdBy],
      );
      return {
        id: res.rows[0].id,
        name: res.rows[0].name,
        createdAt: res.rows[0].created_at,
      };
    },
  };
}

export class PostgresAuthGroupStore implements AuthGroupStore {
  constructor(private readonly pool: pg.Pool) {}

  async withTransaction<T>(
    fn: (tx: AuthGroupTxStore) => Promise<T>,
    options?: { registrationLock?: boolean },
  ): Promise<T> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      if (options?.registrationLock) {
        await client.query(`SELECT pg_advisory_xact_lock(${REGISTRATION_ADVISORY_LOCK_KEY})`);
      }
      const result = await fn(createTxStore(client));
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async findAccountByEmail(email: string): Promise<AccountRecord | null> {
    const res = await this.pool.query<PgUserRow>(
      `SELECT ${USER_AUTH_SELECT_COLUMNS}
       FROM users WHERE LOWER(email) = LOWER($1)`,
      [email],
    );
    return res.rows[0] ? mapAccount(res.rows[0]) : null;
  }

  async findAccountByUsername(username: string): Promise<AccountRecord | null> {
    const res = await this.pool.query<PgUserRow>(
      `SELECT ${USER_AUTH_SELECT_COLUMNS}
       FROM users WHERE LOWER(username) = LOWER($1)`,
      [username],
    );
    return res.rows[0] ? mapAccount(res.rows[0]) : null;
  }

  async findAccountByIdentifier(identifier: string): Promise<AccountRecord | null> {
    const res = await this.pool.query<PgUserRow>(
      `SELECT ${USER_AUTH_SELECT_COLUMNS}
       FROM users
       WHERE LOWER(email) = LOWER($1) OR LOWER(username) = LOWER($1)
       ORDER BY (LOWER(email) = LOWER($1)) DESC
       LIMIT 1`,
      [identifier],
    );
    return res.rows[0] ? mapAccount(res.rows[0]) : null;
  }

  async findAccountByVerifiedRecoveryEmail(recoveryEmail: string): Promise<AccountRecord | null> {
    const res = await this.pool.query<PgUserRow>(
      `SELECT ${USER_AUTH_SELECT_COLUMNS}
       FROM users
       WHERE LOWER(recovery_email) = LOWER($1) AND recovery_email_verified = TRUE
       ORDER BY created_at ASC
       LIMIT 1`,
      [recoveryEmail],
    );
    return res.rows[0] ? mapAccount(res.rows[0]) : null;
  }

  async findAccountById(id: string): Promise<PublicAccountRecord | null> {
    const res = await this.pool.query<Omit<PgUserRow, 'password_hash'>>(
      `SELECT ${USER_SELECT_COLUMNS} FROM users WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? mapPublicAccount(res.rows[0]) : null;
  }

  async findAccountWithPasswordById(id: string): Promise<AccountRecord | null> {
    const res = await this.pool.query<PgUserRow>(
      `SELECT ${USER_AUTH_SELECT_COLUMNS} FROM users WHERE id = $1`,
      [id],
    );
    return res.rows[0] ? mapAccount(res.rows[0]) : null;
  }

  async updateAccountProfile(
    userId: string,
    patch: {
      email?: string;
      username?: string;
      avatarUrl?: string | null;
      haloColor?: string | null;
      fuzzCircleColor?: string | null;
    },
  ): Promise<
    | { status: 'ok'; account: PublicAccountRecord }
    | { status: 'email_conflict' }
    | { status: 'username_conflict' }
    | { status: 'not_found' }
  > {
    const sets: string[] = [];
    const params: unknown[] = [];

    if (patch.username !== undefined) {
      params.push(patch.username);
      sets.push(`username = $${params.length}`);
    }
    if (patch.email !== undefined) {
      params.push(patch.email);
      sets.push(`email = $${params.length}`);
    }
    if (patch.avatarUrl !== undefined) {
      params.push(patch.avatarUrl);
      sets.push(`avatar_url = $${params.length}`);
    }
    if (patch.haloColor !== undefined) {
      params.push(patch.haloColor);
      sets.push(`halo_color = $${params.length}`);
    }
    if (patch.fuzzCircleColor !== undefined) {
      params.push(patch.fuzzCircleColor);
      sets.push(`fuzz_circle_color = $${params.length}`);
    }

    if (sets.length === 0) {
      const current = await this.findAccountById(userId);
      return current ? { status: 'ok', account: current } : { status: 'not_found' };
    }

    if (patch.email !== undefined) {
      const dup = await this.pool.query<{ id: string }>(
        'SELECT id FROM users WHERE LOWER(email) = LOWER($1) AND id <> $2 LIMIT 1',
        [patch.email, userId],
      );
      if (dup.rows.length > 0) {
        return { status: 'email_conflict' };
      }
    }

    if (patch.username !== undefined) {
      const dupUsername = await this.pool.query<{ id: string }>(
        'SELECT id FROM users WHERE LOWER(username) = LOWER($1) AND id <> $2 LIMIT 1',
        [patch.username, userId],
      );
      if (dupUsername.rows.length > 0) {
        return { status: 'username_conflict' };
      }
    }

    params.push(userId);
    try {
      const res = await this.pool.query<Omit<PgUserRow, 'password_hash'>>(
        `UPDATE users SET ${sets.join(', ')}
         WHERE id = $${params.length}
         RETURNING ${USER_SELECT_COLUMNS}`,
        params,
      );
      const row = res.rows[0];
      return row ? { status: 'ok', account: mapPublicAccount(row) } : { status: 'not_found' };
    } catch (err) {
      const pgErr = err as { code?: string; constraint?: string };
      if (pgErr.code === '23505') {
        if (pgErr.constraint === 'idx_users_username_lower') {
          return { status: 'username_conflict' };
        }
        return { status: 'email_conflict' };
      }
      throw err;
    }
  }

  async updateRecoveryEmail(
    userId: string,
    recoveryEmail: string | null,
    verified: boolean,
  ): Promise<PublicAccountRecord | null> {
    const res = await this.pool.query<Omit<PgUserRow, 'password_hash'>>(
      `UPDATE users
       SET recovery_email = $1, recovery_email_verified = $2
       WHERE id = $3
       RETURNING ${USER_SELECT_COLUMNS}`,
      [recoveryEmail, verified, userId],
    );
    return res.rows[0] ? mapPublicAccount(res.rows[0]) : null;
  }

  async updateAccountPassword(userId: string, passwordHash: string): Promise<boolean> {
    const res = await this.pool.query('UPDATE users SET password_hash = $1 WHERE id = $2', [
      passwordHash,
      userId,
    ]);
    return (res.rowCount ?? 0) > 0;
  }

  async listAccountMemberships(userId: string): Promise<MembershipSummaryRecord[]> {
    const res = await this.pool.query<{
      group_id: string;
      name: string;
      role: GroupRole;
      privacy: PrivacyMode;
      joined_at: Date;
    }>(
      `SELECT g.id AS group_id, g.name, gm.role, gm.privacy, gm.joined_at
       FROM group_memberships gm
       JOIN groups g ON g.id = gm.group_id
       WHERE gm.user_id = $1
       ORDER BY gm.joined_at ASC`,
      [userId],
    );
    return res.rows.map((r) => ({
      groupId: r.group_id,
      name: r.name,
      role: r.role,
      privacy: r.privacy,
      joinedAt: r.joined_at,
    }));
  }

  async listGroupsWithMembers(userId: string): Promise<GroupWithMembers[]> {
    const groupsRes = await this.pool.query<{
      id: string;
      name: string;
      created_at: Date;
      my_role: GroupRole;
      my_privacy: PrivacyMode;
    }>(
      `SELECT g.id, g.name, g.created_at, gm.role AS my_role, gm.privacy AS my_privacy
       FROM group_memberships gm
       JOIN groups g ON g.id = gm.group_id
       WHERE gm.user_id = $1
       ORDER BY g.created_at ASC`,
      [userId],
    );

    const groupIds = groupsRes.rows.map((g) => g.id);
    const membersByGroup = new Map<string, GroupMemberEntry[]>();

    if (groupIds.length > 0) {
      const membersRes = await this.pool.query<{
        group_id: string;
        user_id: string;
        username: string;
        avatar_url: string | null;
        halo_color: string | null;
        fuzz_circle_color: string | null;
        role: GroupRole;
        privacy: PrivacyMode;
        joined_at: Date;
      }>(
        `SELECT gm.group_id, gm.user_id, u.username, u.avatar_url, u.halo_color, u.fuzz_circle_color,
                gm.role, gm.privacy, gm.joined_at
         FROM group_memberships gm
         JOIN users u ON u.id = gm.user_id
         WHERE gm.group_id = ANY($1::uuid[])
         ORDER BY gm.joined_at ASC`,
        [groupIds],
      );

      for (const row of membersRes.rows) {
        const list = membersByGroup.get(row.group_id) ?? [];
        list.push({
          userId: row.user_id,
          username: row.username,
          avatarUrl: row.avatar_url ?? null,
          haloColor: row.halo_color ?? null,
          fuzzCircleColor: row.fuzz_circle_color ?? null,
          role: row.role,
          privacy: row.privacy,
          joinedAt: row.joined_at.toISOString(),
        });
        membersByGroup.set(row.group_id, list);
      }
    }

    return groupsRes.rows.map((g) => ({
      id: g.id,
      name: g.name,
      createdAt: g.created_at.toISOString(),
      myRole: g.my_role,
      myPrivacy: g.my_privacy,
      members: membersByGroup.get(g.id) ?? [],
    }));
  }

  async findInviteByToken(token: string): Promise<InviteRecord | null> {
    const res = await this.pool.query<PgInviteRow>(
      `SELECT gi.token, gi.group_id, g.name AS group_name, gi.assigned_role,
              gi.max_uses, gi.uses, gi.expires_at
       FROM group_invites gi
       JOIN groups g ON g.id = gi.group_id
       WHERE gi.token = $1`,
      [token],
    );
    return res.rows[0] ? mapInvite(res.rows[0]) : null;
  }

  async findGroupById(groupId: string): Promise<{ id: string; name: string } | null> {
    const res = await this.pool.query<{ id: string; name: string }>(
      'SELECT id, name FROM groups WHERE id = $1',
      [groupId],
    );
    return res.rows[0] ?? null;
  }

  async findMembership(userId: string, groupId: string) {
    const res = await this.pool.query<{ role: GroupRole; privacy: PrivacyMode }>(
      'SELECT role, privacy FROM group_memberships WHERE user_id = $1 AND group_id = $2',
      [userId, groupId],
    );
    return res.rows[0] ?? null;
  }

  async hasAnyAdminMembership(userId: string): Promise<boolean> {
    const res = await this.pool.query<{ exists: boolean }>(
      `SELECT EXISTS(
         SELECT 1 FROM group_memberships
         WHERE user_id = $1 AND role = 'ADMIN'
       ) AS exists`,
      [userId],
    );
    return Boolean(res.rows[0]?.exists);
  }

  async updateMembershipPrivacy(
    userId: string,
    groupId: string,
    privacy: PrivacyMode,
  ): Promise<PrivacyMode | null> {
    const res = await this.pool.query<{ privacy: PrivacyMode }>(
      `UPDATE group_memberships
       SET privacy = $1
       WHERE user_id = $2 AND group_id = $3
       RETURNING privacy`,
      [privacy, userId, groupId],
    );
    return res.rows[0]?.privacy ?? null;
  }

  async updateMembershipRole(
    userId: string,
    groupId: string,
    role: GroupRole,
  ): Promise<{ userId: string; role: GroupRole } | null> {
    const res = await this.pool.query<{ user_id: string; role: GroupRole }>(
      `UPDATE group_memberships
       SET role = $1
       WHERE user_id = $2 AND group_id = $3
       RETURNING user_id, role`,
      [role, userId, groupId],
    );
    return res.rows[0] ? { userId: res.rows[0].user_id, role: res.rows[0].role } : null;
  }

  async insertInvite(input: {
    token: string;
    groupId: string;
    assignedRole: GroupRole;
    createdBy: string;
    maxUses: number;
    expiresAt: Date;
  }): Promise<void> {
    await this.pool.query(
      `INSERT INTO group_invites (token, group_id, assigned_role, created_by, max_uses, uses, expires_at)
       VALUES ($1, $2, $3, $4, $5, 0, $6)`,
      [
        input.token,
        input.groupId,
        input.assignedRole,
        input.createdBy,
        input.maxUses,
        input.expiresAt,
      ],
    );
  }

  async listInvites(caller: { userId: string; systemRole: SystemRole }): Promise<InviteRecord[]> {
    const isHostAdmin = caller.systemRole === 'HOST_ADMIN';
    const query = isHostAdmin
      ? `SELECT gi.token, gi.group_id, g.name AS group_name, gi.assigned_role,
                gi.max_uses, gi.uses, gi.expires_at
         FROM group_invites gi
         JOIN groups g ON g.id = gi.group_id
         ORDER BY gi.expires_at DESC`
      : `SELECT gi.token, gi.group_id, g.name AS group_name, gi.assigned_role,
                gi.max_uses, gi.uses, gi.expires_at
         FROM group_invites gi
         JOIN groups g ON g.id = gi.group_id
         JOIN group_memberships gm ON gm.group_id = gi.group_id
         WHERE gm.user_id = $1 AND gm.role = 'ADMIN'
         ORDER BY gi.expires_at DESC`;

    const res = await this.pool.query<PgInviteRow>(query, isHostAdmin ? [] : [caller.userId]);
    return res.rows.map(mapInvite);
  }

  async deleteInvite(token: string): Promise<boolean> {
    const res = await this.pool.query('DELETE FROM group_invites WHERE token = $1', [token]);
    return (res.rowCount ?? 0) > 0;
  }

  async deleteAccountById(userId: string): Promise<PublicAccountRecord | null> {
    const client = await this.pool.connect();
    try {
      await client.query('BEGIN');
      const res = await client.query<Omit<PgUserRow, 'password_hash'>>(
        `DELETE FROM users WHERE id = $1 RETURNING ${USER_SELECT_COLUMNS}`,
        [userId],
      );
      const removed = res.rows[0] ? mapPublicAccount(res.rows[0]) : null;
      if (removed) {
        await client.query(
          `DELETE FROM registration_requests WHERE LOWER(email) = LOWER($1)`,
          [removed.email],
        );
      }
      await client.query('COMMIT');
      return removed;
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
}

export class RedisSessionStore implements SessionStore {
  constructor(private readonly redis: Redis) {}

  async saveSession(account: {
    id: string;
    email: string;
    username: string;
    role: SystemRole;
  }): Promise<void> {
    await this.redis.set(
      `${SESSION_USER_PREFIX}${account.id}`,
      JSON.stringify({
        userId: account.id,
        email: account.email,
        username: account.username,
        role: account.role,
        updatedAt: new Date().toISOString(),
      }),
      'EX',
      60 * 60 * 24 * 7,
    );
  }

  async saveTrackerTokenJti(userId: string, jti: string, expiresInDays: number): Promise<void> {
    const key = `${TRACKER_JTI_USER_PREFIX}${userId}`;
    const prevJti = await this.redis.get(key).catch(() => null);
    if (prevJti && prevJti !== jti) {
      await this.redis.del(`${OVERLAND_PENDING_SET_PREFIX}${prevJti}`).catch(() => {});
    }
    await this.redis.set(
      key,
      jti,
      'EX',
      Math.max(60, Math.round(expiresInDays * 24 * 60 * 60)),
    );
  }

  async revokeTrackerTokenJti(userId: string): Promise<void> {
    const key = `${TRACKER_JTI_USER_PREFIX}${userId}`;
    const prevJti = await this.redis.get(key).catch(() => null);
    await this.redis.del(key);
    if (prevJti) {
      await this.redis.del(`${OVERLAND_PENDING_SET_PREFIX}${prevJti}`).catch(() => {});
    }
  }

  async getTrackerTokenStatus(
    userId: string,
  ): Promise<{ active: boolean; ttlSeconds: number; jti?: string }> {
    const key = `${TRACKER_JTI_USER_PREFIX}${userId}`;
    const [val, ttl] = await Promise.all([this.redis.get(key), this.redis.ttl(key)]);
    const active = Boolean(val) && ttl > 0;
    return {
      active,
      ttlSeconds: ttl > 0 ? ttl : 0,
      ...(active && val ? { jti: val } : {}),
    };
  }

  async publishProfileUpdated(event: {
    userId: string;
    username: string;
    avatarUrl: string | null;
    groupIds: string[];
  }): Promise<void> {
    await this.redis.publish(USER_PROFILE_UPDATED_CHANNEL, JSON.stringify(event));
  }

  async publishPrivacyUpdated(event: {
    userId: string;
    groupId: string;
    privacy: PrivacyMode;
  }): Promise<void> {
    await this.redis.publish(USER_PRIVACY_UPDATED_CHANNEL, JSON.stringify(event));
  }

  async markAccountRemoved(
    userId: string,
    email?: string,
    storageKeys?: string[],
  ): Promise<void> {
    const reason = 'Your account was removed from this server by an administrator.';
    const payload = {
      userId,
      email,
      reason,
      removedAt: new Date().toISOString(),
      ...(storageKeys && storageKeys.length > 0 ? { storageKeys } : {}),
    };
    const pipeline = this.redis.pipeline();
    pipeline.set(`${REMOVED_USER_PREFIX}${userId}`, '1', 'EX', 60 * 60 * 24 * 30);
    pipeline.del(
      `${SESSION_USER_PREFIX}${userId}`,
      `${SOCKETS_USER_PREFIX}${userId}`,
      `${TRACKER_JTI_USER_PREFIX}${userId}`,
      `${TELEMETRY_USER_PREFIX}${userId}`,
    );
    await pipeline.exec();
    await this.redis.publish(USER_ACCOUNT_REMOVED_CHANNEL, JSON.stringify(payload));
  }

  async saveEmailChallenge(
    key: string,
    record: EmailChallengeRecord,
    ttlSeconds: number,
  ): Promise<void> {
    await this.redis.set(
      `auth:email_challenge:${key}`,
      JSON.stringify(record),
      'EX',
      Math.max(60, Math.round(ttlSeconds)),
    );
  }

  async getEmailChallenge(key: string): Promise<EmailChallengeRecord | null> {
    const raw = await this.redis.get(`auth:email_challenge:${key}`);
    if (!raw) return null;
    try {
      return JSON.parse(raw) as EmailChallengeRecord;
    } catch {
      return null;
    }
  }

  async deleteEmailChallenge(key: string): Promise<void> {
    await this.redis.del(`auth:email_challenge:${key}`);
  }
}

async function computeDirectorySizeBytes(dirPath: string): Promise<number> {
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    let total = 0;
    for (const entry of entries) {
      const full = path.join(dirPath, entry.name);
      if (entry.isFile()) {
        const stat = await fs.promises.stat(full);
        total += stat.size;
      } else if (entry.isDirectory()) {
        total += await computeDirectorySizeBytes(full);
      }
    }
    return total;
  } catch {
    return 0;
  }
}

export class PostgresRedisTelemetryStore implements TelemetryQueryStore {
  constructor(
    private readonly pool: pg.Pool,
    private readonly redis: Redis,
    private readonly logDir: string,
  ) {}

  computeLogStorageBytes(): Promise<number> {
    return computeDirectorySizeBytes(this.logDir);
  }

  getDatabaseTelemetry() {
    return getDatabaseTelemetry(this.pool);
  }

  getUserTelemetry(userId: string) {
    return getUserTelemetryFromRedis(this.redis, userId);
  }

  getRecentLogLines(limit: number): Promise<string[]> {
    return this.redis.lrange(LOGS_RING_KEY, 0, Math.max(0, limit - 1));
  }

  getRedisTelemetry() {
    return getRedisTelemetrySnapshot(this.redis);
  }

  getClusterNodes() {
    return listClusterNodeTelemetry(this.redis);
  }

  listAdminNotices() {
    return listAdminNotices(this.redis);
  }
}
