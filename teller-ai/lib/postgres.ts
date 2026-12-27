import { Pool } from "pg";
import { MAX_USER_MEMORIES, MAX_USER_MEMORY_CHARS } from "@/lib/user-memory";
import type { PendingAppAction } from "@/lib/composio";
import type { CodeProjectVerification } from "@/lib/code-generation-types";

const MAX_ACTIVE_CODE_GENERATION_JOBS_PER_USER = 4;
const MAX_ACTIVE_CODE_GENERATION_JOBS_PER_HISTORY = 8;

type UserChatData = {
  history: unknown[];
  usageMonth: string;
  usageCount: number;
};

export type UserAccountData = {
  planKey: string;
  email: string;
  emailVerified: boolean;
  firstName: string;
  surname: string;
  country: string;
  phoneCountry: string;
  phoneNumber: string;
};

export type GoogleConnectionRecord = {
  email: string;
  encryptedTokens: string;
};

export type GooglePendingAction = {
  type: "gmail.create_draft" | "calendar.create_event";
  arguments: Record<string, unknown>;
};

export type UserMemory = {
  id: string;
  memory: string;
  createdAt: string;
};

export type AnomalyEvent = {
  id: string;
  historyId: string;
  title: string;
  reporterEmail: string | null;
  findings: Array<{ code: string; detail: string }>;
  firstSeenAt: string;
  lastSeenAt: string;
};

export type CodeGenerationJob = {
  id: string;
  userId: string;
  historyId: string;
  prompt: string;
  sourceCode: string | null;
  usageDate: string;
  usageReserved: boolean;
  workerId: string;
};

export type UserCodeGenerationJob = {
  id: string;
  status: "queued" | "running" | "completed" | "failed";
  mediaId: string | null;
  projectName: string | null;
  message: string | null;
  verification: CodeProjectVerification | null;
  error: string | null;
};

function parseCodeProjectVerification(value: unknown): CodeProjectVerification | null {
  if (value === null) return null;
  if (typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Stored project verification data is invalid.");
  }
  const verification = value as Record<string, unknown>;
  if (
    (verification.kind !== "static" && verification.kind !== "application") ||
    !Array.isArray(verification.checks) ||
    !verification.checks.every((check): check is string => typeof check === "string")
  ) {
    throw new Error("Stored project verification data is invalid.");
  }
  return { kind: verification.kind, checks: verification.checks };
}

const globalForPostgres = globalThis as typeof globalThis & {
  tellerPostgresPool?: Pool;
  tellerPostgresSchema?: Promise<void>;
  tellerCyberAgentPostgresPool?: Pool;
  tellerCyberAgentPostgresSchema?: Promise<void>;
};

function getPool() {
  if (!globalForPostgres.tellerPostgresPool) {
    const connectionString = process.env.DATABASE_URL;
    if (!connectionString) throw new Error("DATABASE_URL is not configured.");
    globalForPostgres.tellerPostgresPool = new Pool({ connectionString, max: 5 });
  }
  return globalForPostgres.tellerPostgresPool;
}

function getCyberAgentPool() {
  if (!globalForPostgres.tellerCyberAgentPostgresPool) {
    const connectionString = process.env.CYBERMAIL_DATABASE_URL || process.env.DATABASE_URL;
    if (!connectionString) {
      throw new Error("CYBERMAIL_DATABASE_URL or DATABASE_URL must be configured.");
    }
    globalForPostgres.tellerCyberAgentPostgresPool = new Pool({ connectionString, max: 5 });
  }
  return globalForPostgres.tellerCyberAgentPostgresPool;
}

async function deleteUserRows(pool: Pool, userId: string, statements: string[]) {
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    for (const statement of statements) {
      await client.query(statement, [userId]);
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

async function ensureSchema() {
  if (!globalForPostgres.tellerPostgresSchema) {
    globalForPostgres.tellerPostgresSchema = getPool().query(`
      CREATE TABLE IF NOT EXISTS teller_user_chat_data (
        user_id TEXT PRIMARY KEY,
        usage_month TEXT NOT NULL,
        usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
        history JSONB NOT NULL DEFAULT '[]'::jsonb,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).then(async () => {
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_chat_media (
          id UUID PRIMARY KEY,
          user_id TEXT NOT NULL,
          history_id TEXT NOT NULL,
          file_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          file_size INTEGER NOT NULL,
          media_data BYTEA NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_accounts (
          user_id TEXT PRIMARY KEY,
          plan_key TEXT NOT NULL DEFAULT 'free',
          email TEXT NOT NULL DEFAULT '',
          email_verified BOOLEAN NOT NULL DEFAULT FALSE,
          first_name TEXT NOT NULL DEFAULT '',
          surname TEXT NOT NULL DEFAULT '',
          country TEXT NOT NULL DEFAULT '',
          phone_country TEXT NOT NULL DEFAULT '',
          phone_number TEXT NOT NULL DEFAULT '',
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        ALTER TABLE teller_user_accounts
          ADD COLUMN IF NOT EXISTS email TEXT NOT NULL DEFAULT '',
          ADD COLUMN IF NOT EXISTS email_verified BOOLEAN NOT NULL DEFAULT FALSE
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_voice_prompts (
          user_id TEXT PRIMARY KEY,
          file_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          file_size INTEGER NOT NULL,
          media_data BYTEA NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_shared_voice_prompt (
          id TEXT PRIMARY KEY CHECK (id = 'shared'),
          file_name TEXT NOT NULL,
          content_type TEXT NOT NULL,
          file_size INTEGER NOT NULL,
          media_data BYTEA NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_daily_image_usage (
          user_id TEXT NOT NULL,
          usage_date DATE NOT NULL,
          usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, usage_date)
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_daily_video_usage (
          user_id TEXT NOT NULL,
          usage_date DATE NOT NULL,
          usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, usage_date)
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_daily_code_build_usage (
          user_id TEXT NOT NULL,
          usage_date DATE NOT NULL,
          usage_count INTEGER NOT NULL DEFAULT 0 CHECK (usage_count >= 0),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          PRIMARY KEY (user_id, usage_date)
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_code_generation_jobs (
          id UUID PRIMARY KEY,
          user_id TEXT NOT NULL,
          history_id TEXT NOT NULL,
          prompt TEXT NOT NULL,
          source_code TEXT,
          usage_date DATE NOT NULL,
          usage_reserved BOOLEAN NOT NULL DEFAULT FALSE,
          status TEXT NOT NULL DEFAULT 'queued'
            CHECK (status IN ('queued', 'running', 'completed', 'failed')),
          worker_id TEXT,
          media_id UUID,
          project_name TEXT,
          message TEXT,
          verification JSONB,
          error TEXT,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        ALTER TABLE teller_code_generation_jobs
        ADD COLUMN IF NOT EXISTS verification JSONB
      `);
      await getPool().query(`
        CREATE INDEX IF NOT EXISTS teller_code_generation_jobs_queue_idx
        ON teller_code_generation_jobs (status, created_at)
      `);
      await getPool().query(`
        CREATE INDEX IF NOT EXISTS teller_code_generation_jobs_active_user_idx
        ON teller_code_generation_jobs (user_id, updated_at)
        WHERE status = 'running'
      `);
      await getPool().query(`
        CREATE INDEX IF NOT EXISTS teller_code_generation_jobs_active_history_idx
        ON teller_code_generation_jobs (user_id, history_id, updated_at)
        WHERE status = 'running'
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_profile_pictures (
          user_id TEXT PRIMARY KEY,
          content_type TEXT NOT NULL,
          media_data BYTEA NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_user_memories (
          id UUID PRIMARY KEY,
          user_id TEXT NOT NULL,
          memory TEXT NOT NULL CHECK (char_length(memory) <= ${MAX_USER_MEMORY_CHARS}),
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE INDEX IF NOT EXISTS teller_chat_media_user_history_idx
        ON teller_chat_media (user_id, history_id)
      `);
      await getPool().query(`
        CREATE UNIQUE INDEX IF NOT EXISTS teller_user_memories_user_memory_idx
        ON teller_user_memories (user_id, lower(memory))
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_google_connections (
          user_id TEXT PRIMARY KEY,
          email TEXT NOT NULL,
          encrypted_tokens TEXT NOT NULL,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_google_oauth_states (
          state_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          return_to TEXT NOT NULL DEFAULT '/chat?agent=cyber',
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_google_pending_actions (
          id UUID PRIMARY KEY,
          user_id TEXT NOT NULL,
          action JSONB NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_composio_pending_actions (
          id UUID PRIMARY KEY,
          user_id TEXT NOT NULL,
          action JSONB NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
      // Remove persisted data for the retired custom-MCP feature.
      await getPool().query(`
        DROP TABLE IF EXISTS
          teller_custom_mcp_pending_actions,
          teller_custom_mcp_sandboxes,
          teller_custom_mcp_tools
      `);
      await getPool().query(`
        CREATE TABLE IF NOT EXISTS teller_anomaly_events (
          id TEXT PRIMARY KEY,
          user_id TEXT,
          reporter_email TEXT,
          history_id TEXT NOT NULL,
          title TEXT NOT NULL,
          findings JSONB NOT NULL DEFAULT '[]'::jsonb,
          status TEXT NOT NULL CHECK (status IN ('open', 'resolved')),
          first_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          last_seen_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
      `);
      await getPool().query(`
        CREATE INDEX IF NOT EXISTS teller_anomaly_events_status_last_seen_idx
        ON teller_anomaly_events (status, last_seen_at DESC)
      `);
    }).catch((error: unknown) => {
      globalForPostgres.tellerPostgresSchema = undefined;
      throw error;
    });
  }
  await globalForPostgres.tellerPostgresSchema;
}

async function ensureCyberAgentSchema() {
  if (!globalForPostgres.tellerCyberAgentPostgresSchema) {
    globalForPostgres.tellerCyberAgentPostgresSchema = getCyberAgentPool().query(`
      CREATE TABLE IF NOT EXISTS teller_google_connections (
        user_id TEXT PRIMARY KEY,
        email TEXT NOT NULL,
        encrypted_tokens TEXT NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `).then(async () => {
      await getCyberAgentPool().query(`
        CREATE TABLE IF NOT EXISTS teller_google_oauth_states (
          state_hash TEXT PRIMARY KEY,
          user_id TEXT NOT NULL,
          return_to TEXT NOT NULL DEFAULT '/chat?agent=cyber',
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
      await getCyberAgentPool().query(`
        ALTER TABLE teller_google_oauth_states
        ADD COLUMN IF NOT EXISTS return_to TEXT NOT NULL DEFAULT '/chat?agent=cyber'
      `);
      await getCyberAgentPool().query(`
        CREATE TABLE IF NOT EXISTS teller_google_pending_actions (
          id UUID PRIMARY KEY,
          user_id TEXT NOT NULL,
          action JSONB NOT NULL,
          expires_at TIMESTAMPTZ NOT NULL
        )
      `);
    }).catch((error: unknown) => {
      globalForPostgres.tellerCyberAgentPostgresSchema = undefined;
      throw error;
    });
  }
  await globalForPostgres.tellerCyberAgentPostgresSchema;
}

export async function saveGoogleOAuthState(
  stateHash: string,
  userId: string,
  returnTo: "/settings" | "/chat?agent=cyber" = "/chat?agent=cyber",
) {
  await ensureCyberAgentSchema();
  await getCyberAgentPool().query(
    "INSERT INTO teller_google_oauth_states (state_hash, user_id, return_to, expires_at) VALUES ($1, $2, $3, NOW() + INTERVAL '10 minutes')",
    [stateHash, userId, returnTo],
  );
}

export async function consumeGoogleOAuthState(stateHash: string) {
  await ensureCyberAgentSchema();
  const result = await getCyberAgentPool().query<{ user_id: string; return_to: string }>(
    "DELETE FROM teller_google_oauth_states WHERE state_hash = $1 AND expires_at > NOW() RETURNING user_id, return_to",
    [stateHash],
  );
  const row = result.rows[0];
  return row ? { userId: row.user_id, returnTo: row.return_to } : null;
}

export async function saveGoogleConnection(
  userId: string,
  email: string,
  encryptedTokens: string,
) {
  await ensureCyberAgentSchema();
  await getCyberAgentPool().query(
    `
      INSERT INTO teller_google_connections (user_id, email, encrypted_tokens, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        email = EXCLUDED.email,
        encrypted_tokens = EXCLUDED.encrypted_tokens,
        updated_at = NOW()
    `,
    [userId, email, encryptedTokens],
  );
}

export async function getGoogleConnection(userId: string): Promise<GoogleConnectionRecord | null> {
  await ensureCyberAgentSchema();
  const result = await getCyberAgentPool().query<{
    email: string;
    encrypted_tokens: string;
  }>(
    "SELECT email, encrypted_tokens FROM teller_google_connections WHERE user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  return row ? { email: row.email, encryptedTokens: row.encrypted_tokens } : null;
}

export async function deleteGoogleConnection(userId: string) {
  await ensureCyberAgentSchema();
  await getCyberAgentPool().query("DELETE FROM teller_google_connections WHERE user_id = $1", [userId]);
}

export async function createGooglePendingAction(
  userId: string,
  action: GooglePendingAction,
) {
  await ensureCyberAgentSchema();
  const id = crypto.randomUUID();
  await getCyberAgentPool().query(
    "INSERT INTO teller_google_pending_actions (id, user_id, action, expires_at) VALUES ($1, $2, $3::jsonb, NOW() + INTERVAL '10 minutes')",
    [id, userId, JSON.stringify(action)],
  );
  return id;
}

export async function consumeGooglePendingAction(userId: string, id: string) {
  await ensureCyberAgentSchema();
  const result = await getCyberAgentPool().query<{ action: GooglePendingAction }>(
    "DELETE FROM teller_google_pending_actions WHERE id = $1 AND user_id = $2 AND expires_at > NOW() RETURNING action",
    [id, userId],
  );
  return result.rows[0]?.action ?? null;
}

export async function createComposioPendingAction(
  userId: string,
  action: PendingAppAction,
) {
  await ensureSchema();
  const id = crypto.randomUUID();
  await getPool().query("DELETE FROM teller_composio_pending_actions WHERE expires_at <= NOW()");
  await getPool().query(
    "INSERT INTO teller_composio_pending_actions (id, user_id, action, expires_at) VALUES ($1, $2, $3::jsonb, NOW() + INTERVAL '10 minutes')",
    [id, userId, JSON.stringify(action)],
  );
  return id;
}

export async function consumeComposioPendingAction(userId: string, id: string) {
  await ensureSchema();
  await getPool().query("DELETE FROM teller_composio_pending_actions WHERE expires_at <= NOW()");
  const result = await getPool().query<{ action: PendingAppAction }>(
    "DELETE FROM teller_composio_pending_actions WHERE id = $1 AND user_id = $2 AND expires_at > NOW() RETURNING action",
    [id, userId],
  );
  return result.rows[0]?.action ?? null;
}

export async function getComposioPendingAction(userId: string, id: string) {
  await ensureSchema();
  const result = await getPool().query<{ action: PendingAppAction }>(
    "SELECT action FROM teller_composio_pending_actions WHERE id = $1 AND user_id = $2 AND expires_at > NOW()",
    [id, userId],
  );
  return result.rows[0]?.action ?? null;
}

function currentUsageMonth() {
  const now = new Date();
  return `${now.getUTCFullYear()}-${String(now.getUTCMonth() + 1).padStart(2, "0")}`;
}

export function getCurrentUsageDate() {
  return new Date().toISOString().slice(0, 10);
}

export async function getUserAccountData(userId: string): Promise<UserAccountData> {
  await ensureSchema();
  const result = await getPool().query<{
    email: string;
    email_verified: boolean;
    plan_key: string;
    first_name: string;
    surname: string;
    country: string;
    phone_country: string;
    phone_number: string;
  }>(
    `
      SELECT email, email_verified, plan_key, first_name, surname, country, phone_country, phone_number
      FROM teller_user_accounts
      WHERE user_id = $1
    `,
    [userId],
  );
  const row = result.rows[0];
  return row
    ? {
        planKey: row.plan_key,
        email: row.email,
        emailVerified: row.email_verified,
        firstName: row.first_name,
        surname: row.surname,
        country: row.country,
        phoneCountry: row.phone_country,
        phoneNumber: row.phone_number,
      }
    : {
        planKey: "free",
        email: "",
        emailVerified: false,
        firstName: "",
        surname: "",
        country: "",
        phoneCountry: "",
        phoneNumber: "",
      };
}

export async function deleteUserAccountData(userId: string) {
      await ensureSchema();
      await ensureCyberAgentSchema();

      await deleteUserRows(getPool(), userId, [
        "DELETE FROM teller_code_generation_jobs WHERE user_id = $1",
        "DELETE FROM teller_chat_media WHERE user_id = $1",
        "DELETE FROM teller_user_voice_prompts WHERE user_id = $1",
        "DELETE FROM teller_user_daily_image_usage WHERE user_id = $1",
        "DELETE FROM teller_user_daily_video_usage WHERE user_id = $1",
        "DELETE FROM teller_user_daily_code_build_usage WHERE user_id = $1",
        "DELETE FROM teller_user_memories WHERE user_id = $1",
        "DELETE FROM teller_user_profile_pictures WHERE user_id = $1",
        "DELETE FROM teller_user_chat_data WHERE user_id = $1",
        "DELETE FROM teller_user_accounts WHERE user_id = $1",
        "DELETE FROM teller_google_connections WHERE user_id = $1",
        "DELETE FROM teller_google_oauth_states WHERE user_id = $1",
        "DELETE FROM teller_google_pending_actions WHERE user_id = $1",
        "DELETE FROM teller_composio_pending_actions WHERE user_id = $1",
        "DELETE FROM teller_anomaly_events WHERE user_id = $1",
      ]);
      await deleteUserRows(getCyberAgentPool(), userId, [
        "DELETE FROM teller_google_connections WHERE user_id = $1",
        "DELETE FROM teller_google_oauth_states WHERE user_id = $1",
        "DELETE FROM teller_google_pending_actions WHERE user_id = $1",
      ]);
}

export async function saveAnomalyEvent(input: {
  id: string;
  userId: string | null;
  reporterEmail: string | null;
  historyId: string;
  title: string;
  findings: Array<{ code: string; detail: string }>;
}) {
  await ensureSchema();
  if (input.findings.length === 0) {
    await getPool().query(
      "UPDATE teller_anomaly_events SET status = 'resolved', last_seen_at = NOW() WHERE id = $1",
      [input.id],
    );
    return;
  }
  await getPool().query(
    `
      INSERT INTO teller_anomaly_events (
        id, user_id, reporter_email, history_id, title, findings, status
      )
      VALUES ($1, $2, $3, $4, $5, $6::jsonb, 'open')
      ON CONFLICT (id) DO UPDATE SET
        user_id = EXCLUDED.user_id,
        reporter_email = EXCLUDED.reporter_email,
        title = EXCLUDED.title,
        findings = EXCLUDED.findings,
        status = 'open',
        last_seen_at = NOW()
    `,
    [
      input.id,
      input.userId,
      input.reporterEmail,
      input.historyId,
      input.title,
      JSON.stringify(input.findings),
    ],
  );
}

export async function getOpenAnomalyEvents(limit = 100) {
  await ensureSchema();
  const result = await getPool().query<{
    id: string;
    history_id: string;
    title: string;
    reporter_email: string | null;
    findings: Array<{ code: string; detail: string }>;
    first_seen_at: Date;
    last_seen_at: Date;
  }>(
    `
      SELECT id, history_id, title, reporter_email, findings, first_seen_at, last_seen_at
      FROM teller_anomaly_events
      WHERE status = 'open'
      ORDER BY last_seen_at DESC
      LIMIT $1
    `,
    [Math.max(1, Math.min(200, Math.floor(limit)))],
  );
  return result.rows.map((row) => ({
    id: row.id,
    historyId: row.history_id,
    title: row.title,
    reporterEmail: row.reporter_email,
    findings: row.findings,
    firstSeenAt: row.first_seen_at.toISOString(),
    lastSeenAt: row.last_seen_at.toISOString(),
  }));
}

export async function getOpenAnomalyEvent(id: string) {
  await ensureSchema();
  const result = await getPool().query<{
    id: string;
    history_id: string;
    title: string;
    reporter_email: string | null;
    findings: Array<{ code: string; detail: string }>;
    first_seen_at: Date;
    last_seen_at: Date;
  }>(
    `
      SELECT id, history_id, title, reporter_email, findings, first_seen_at, last_seen_at
      FROM teller_anomaly_events
      WHERE id = $1 AND status = 'open'
      LIMIT 1
    `,
    [id],
  );
  const row = result.rows[0];
  return row
    ? {
        id: row.id,
        historyId: row.history_id,
        title: row.title,
        reporterEmail: row.reporter_email,
        findings: row.findings,
        firstSeenAt: row.first_seen_at.toISOString(),
        lastSeenAt: row.last_seen_at.toISOString(),
      }
    : null;
}

export async function resolveAnomalyEvent(id: string) {
  await ensureSchema();
  const result = await getPool().query(
    "UPDATE teller_anomaly_events SET status = 'resolved' WHERE id = $1 AND status = 'open'",
    [id],
  );
  return (result.rowCount || 0) > 0;
}

export async function getAllUserAccountData() {
  await ensureSchema();
  const result = await getPool().query<{
    user_id: string;
    email: string;
    email_verified: boolean;
    plan_key: string;
    first_name: string;
    surname: string;
    country: string;
    phone_number: string;
    updated_at: Date;
  }>(`
    SELECT user_id, email, email_verified, plan_key, first_name, surname, country, phone_number, updated_at
    FROM teller_user_accounts
    WHERE email <> ''
    ORDER BY lower(email), user_id
  `);
  return result.rows.map((row) => ({
    userId: row.user_id,
    email: row.email,
    emailVerified: row.email_verified,
    planKey: row.plan_key,
    firstName: row.first_name,
    surname: row.surname,
    country: row.country,
    phoneNumber: row.phone_number,
    updatedAt: row.updated_at,
  }));
}

export async function syncUserAccountIdentity(
  userId: string,
  identity: {
    email: string;
    emailVerified: boolean;
    firstName: string;
    surname: string;
  },
) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_user_accounts (
        user_id, email, email_verified, first_name, surname, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        email = EXCLUDED.email,
        email_verified = EXCLUDED.email_verified,
        first_name = CASE
          WHEN teller_user_accounts.first_name = '' THEN EXCLUDED.first_name
          ELSE teller_user_accounts.first_name
        END,
        surname = CASE
          WHEN teller_user_accounts.surname = '' THEN EXCLUDED.surname
          ELSE teller_user_accounts.surname
        END,
        updated_at = NOW()
    `,
    [
      userId,
      identity.email.trim().toLowerCase(),
      identity.emailVerified,
      identity.firstName,
      identity.surname,
    ],
  );
}

export async function findUserAccountIdsByEmail(email: string) {
  await ensureSchema();
  const result = await getPool().query<{ user_id: string }>(
    `
      SELECT user_id
      FROM teller_user_accounts
      WHERE lower(email) = lower($1) AND email_verified = TRUE
      ORDER BY user_id
      LIMIT 2
    `,
    [email.trim()],
  );
  return result.rows.map((row) => row.user_id);
}

export async function updateUserAccountProfile(
  userId: string,
  profile: Pick<UserAccountData, "firstName" | "surname" | "country" | "phoneCountry" | "phoneNumber">,
) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_user_accounts (
        user_id, first_name, surname, country, phone_country, phone_number, updated_at
      )
      VALUES ($1, $2, $3, $4, $5, $6, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        first_name = EXCLUDED.first_name,
        surname = EXCLUDED.surname,
        country = EXCLUDED.country,
        phone_country = EXCLUDED.phone_country,
        phone_number = EXCLUDED.phone_number,
        updated_at = NOW()
    `,
    [userId, profile.firstName, profile.surname, profile.country, profile.phoneCountry, profile.phoneNumber],
  );
}

export async function getUserProfilePicture(userId: string) {
  await ensureSchema();
  const result = await getPool().query<{ content_type: string; media_data: Buffer }>(
    "SELECT content_type, media_data FROM teller_user_profile_pictures WHERE user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  return row ? { contentType: row.content_type, mediaData: row.media_data } : null;
}

export async function saveUserProfilePicture(userId: string, mediaData: Buffer) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_user_profile_pictures (user_id, content_type, media_data, updated_at)
      VALUES ($1, 'image/webp', $2, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        content_type = EXCLUDED.content_type,
        media_data = EXCLUDED.media_data,
        updated_at = NOW()
    `,
    [userId, mediaData],
  );
}

export async function deleteUserProfilePicture(userId: string) {
  await ensureSchema();
  await getPool().query("DELETE FROM teller_user_profile_pictures WHERE user_id = $1", [userId]);
}

export async function updateUserAccountPlan(userId: string, planKey: string) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_user_accounts (user_id, plan_key, updated_at)
      VALUES ($1, $2, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        plan_key = EXCLUDED.plan_key,
        updated_at = NOW()
    `,
    [userId, planKey],
  );
}

export async function getUserDailyImageUsage(userId: string, usageDate = getCurrentUsageDate()) {
  await ensureSchema();
  const result = await getPool().query<{ usage_count: number }>(
    "SELECT usage_count FROM teller_user_daily_image_usage WHERE user_id = $1 AND usage_date = $2",
    [userId, usageDate],
  );
  return result.rows[0]?.usage_count ?? 0;
}

export async function reserveUserDailyImageGeneration(
  userId: string,
  limit: number,
  usageDate = getCurrentUsageDate(),
) {
  await ensureSchema();
  const result = await getPool().query<{ usage_count: number }>(
    `
      INSERT INTO teller_user_daily_image_usage (user_id, usage_date, usage_count, updated_at)
      VALUES ($1, $2, 1, NOW())
      ON CONFLICT (user_id, usage_date) DO UPDATE SET
        usage_count = teller_user_daily_image_usage.usage_count + 1,
        updated_at = NOW()
      WHERE teller_user_daily_image_usage.usage_count < $3
      RETURNING usage_count
    `,
    [userId, usageDate, limit],
  );
  return result.rows[0]?.usage_count ?? null;
}

export async function releaseUserDailyImageGeneration(userId: string, usageDate: string) {
  await ensureSchema();
  await getPool().query(
    `
      UPDATE teller_user_daily_image_usage
      SET usage_count = GREATEST(usage_count - 1, 0), updated_at = NOW()
      WHERE user_id = $1 AND usage_date = $2
    `,
    [userId, usageDate],
  );
}

export async function getUserDailyVideoUsage(userId: string, usageDate = getCurrentUsageDate()) {
  await ensureSchema();
  const result = await getPool().query<{ usage_count: number }>(
    "SELECT usage_count FROM teller_user_daily_video_usage WHERE user_id = $1 AND usage_date = $2",
    [userId, usageDate],
  );
  return result.rows[0]?.usage_count ?? 0;
}

export async function reserveUserDailyVideoGeneration(
  userId: string,
  limit: number,
  usageDate = getCurrentUsageDate(),
) {
  await ensureSchema();
  const result = await getPool().query<{ usage_count: number }>(
    `
      INSERT INTO teller_user_daily_video_usage (user_id, usage_date, usage_count, updated_at)
      VALUES ($1, $2, 1, NOW())
      ON CONFLICT (user_id, usage_date) DO UPDATE SET
        usage_count = teller_user_daily_video_usage.usage_count + 1,
        updated_at = NOW()
      WHERE teller_user_daily_video_usage.usage_count < $3
      RETURNING usage_count
    `,
    [userId, usageDate, limit],
  );
  return result.rows[0]?.usage_count ?? null;
}

export async function releaseUserDailyVideoGeneration(userId: string, usageDate: string) {
  await ensureSchema();
  await getPool().query(
    `
      UPDATE teller_user_daily_video_usage
      SET usage_count = GREATEST(usage_count - 1, 0), updated_at = NOW()
      WHERE user_id = $1 AND usage_date = $2
    `,
    [userId, usageDate],
  );
}

export async function reserveUserDailyCodeBuild(
  userId: string,
  limit: number,
  usageDate = getCurrentUsageDate(),
) {
  await ensureSchema();
  const result = await getPool().query<{ usage_count: number }>(
    `
      INSERT INTO teller_user_daily_code_build_usage (user_id, usage_date, usage_count, updated_at)
      VALUES ($1, $2, 1, NOW())
      ON CONFLICT (user_id, usage_date) DO UPDATE SET
        usage_count = teller_user_daily_code_build_usage.usage_count + 1,
        updated_at = NOW()
      WHERE teller_user_daily_code_build_usage.usage_count < $3
      RETURNING usage_count
    `,
    [userId, usageDate, limit],
  );
  return result.rows[0]?.usage_count ?? null;
}

export async function releaseUserDailyCodeBuild(userId: string, usageDate: string) {
  await ensureSchema();
  await getPool().query(
    `
      UPDATE teller_user_daily_code_build_usage
      SET usage_count = GREATEST(usage_count - 1, 0), updated_at = NOW()
      WHERE user_id = $1 AND usage_date = $2
    `,
    [userId, usageDate],
  );
}

export async function enqueueCodeGenerationJob(input: {
  userId: string;
  historyId: string;
  prompt: string;
  sourceCode: string | null;
  usageDate: string;
  usageReserved: boolean;
}) {
  await ensureSchema();
  const jobId = crypto.randomUUID();
  await getPool().query(
    `
      INSERT INTO teller_code_generation_jobs
        (id, user_id, history_id, prompt, source_code, usage_date, usage_reserved)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [
      jobId,
      input.userId,
      input.historyId,
      input.prompt,
      input.sourceCode,
      input.usageDate,
      input.usageReserved,
    ],
  );
  return jobId;
}

export async function getUserCodeGenerationJob(userId: string, jobId: string): Promise<UserCodeGenerationJob | null> {
  await ensureSchema();
  const result = await getPool().query<{
    id: string;
    status: UserCodeGenerationJob["status"];
    media_id: string | null;
    project_name: string | null;
    message: string | null;
    verification: unknown;
    error: string | null;
  }>(
    `
      SELECT id, status, media_id, project_name, message, verification, error
      FROM teller_code_generation_jobs
      WHERE user_id = $1 AND id = $2
    `,
    [userId, jobId],
  );
  const row = result.rows[0];
  return row
    ? {
        id: row.id,
        status: row.status,
        mediaId: row.media_id,
        projectName: row.project_name,
        message: row.message,
        verification: parseCodeProjectVerification(row.verification),
        error: row.error,
      }
    : null;
}

export async function claimCodeGenerationJob(workerId: string): Promise<CodeGenerationJob | null> {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    await client.query("SELECT pg_advisory_xact_lock(hashtext('teller_code_generation_jobs_claim'))");
    const result = await client.query<{
      id: string;
      user_id: string;
      history_id: string;
      prompt: string;
      source_code: string | null;
      usage_date: string;
      usage_reserved: boolean;
    }>(
      `
        SELECT candidate.id, candidate.user_id, candidate.history_id, candidate.prompt,
               candidate.source_code, candidate.usage_date, candidate.usage_reserved
        FROM teller_code_generation_jobs AS candidate
        WHERE (
            candidate.status = 'queued'
            OR (candidate.status = 'running' AND candidate.updated_at < NOW() - INTERVAL '3 minutes')
          )
          AND (
            SELECT COUNT(*)
            FROM teller_code_generation_jobs AS active
            WHERE active.user_id = candidate.user_id
              AND active.status = 'running'
              AND active.updated_at >= NOW() - INTERVAL '3 minutes'
          ) < $1
          AND (
            SELECT COUNT(*)
            FROM teller_code_generation_jobs AS active
            WHERE active.user_id = candidate.user_id
              AND active.history_id = candidate.history_id
              AND active.status = 'running'
              AND active.updated_at >= NOW() - INTERVAL '3 minutes'
          ) < $2
        ORDER BY candidate.created_at
        LIMIT 1
        FOR UPDATE OF candidate SKIP LOCKED
      `,
      [
        MAX_ACTIVE_CODE_GENERATION_JOBS_PER_USER,
        MAX_ACTIVE_CODE_GENERATION_JOBS_PER_HISTORY,
      ],
    );
    const row = result.rows[0];
    if (!row) {
      await client.query("COMMIT");
      return null;
    }
    await client.query(
      `
        UPDATE teller_code_generation_jobs
        SET status = 'running', worker_id = $2, updated_at = NOW()
        WHERE id = $1
      `,
      [row.id, workerId],
    );
    await client.query("COMMIT");
    return {
      id: row.id,
      userId: row.user_id,
      historyId: row.history_id,
      prompt: row.prompt,
      sourceCode: row.source_code,
      usageDate: row.usage_date,
      usageReserved: row.usage_reserved,
      workerId,
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function heartbeatCodeGenerationJob(jobId: string, workerId: string) {
  await ensureSchema();
  const result = await getPool().query(
    `
      UPDATE teller_code_generation_jobs
      SET updated_at = NOW()
      WHERE id = $1 AND worker_id = $2 AND status = 'running'
    `,
    [jobId, workerId],
  );
  return result.rowCount === 1;
}

export async function completeCodeGenerationJob(input: {
  job: CodeGenerationJob;
  fileName: string;
  projectName: string;
  message: string;
  verification: CodeProjectVerification;
  mediaData: Buffer;
}) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const jobResult = await client.query(
      `
        SELECT id FROM teller_code_generation_jobs
        WHERE id = $1 AND worker_id = $2 AND status = 'running'
        FOR UPDATE
      `,
      [input.job.id, input.job.workerId],
    );
    if (jobResult.rowCount !== 1) {
      await client.query("ROLLBACK");
      return null;
    }
    const mediaId = crypto.randomUUID();
    await client.query(
      `
        INSERT INTO teller_chat_media
          (id, user_id, history_id, file_name, content_type, file_size, media_data)
        VALUES ($1, $2, $3, $4, 'application/zip', $5, $6)
      `,
      [
        mediaId,
        input.job.userId,
        input.job.historyId,
        input.fileName,
        input.mediaData.length,
        input.mediaData,
      ],
    );
    await client.query(
      `
        UPDATE teller_code_generation_jobs
        SET status = 'completed', media_id = $2, project_name = $3, message = $4, verification = $5::jsonb,
            prompt = '', source_code = NULL, updated_at = NOW()
        WHERE id = $1
      `,
      [
        input.job.id,
        mediaId,
        input.projectName,
        input.message.slice(0, 1000),
        JSON.stringify(input.verification),
      ],
    );
    await client.query("COMMIT");
    return mediaId;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function failCodeGenerationJob(job: CodeGenerationJob, error: string) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    const result = await client.query<{ usage_reserved: boolean; user_id: string; usage_date: string }>(
      `
        UPDATE teller_code_generation_jobs
        SET status = 'failed', error = $3, prompt = '', source_code = NULL, updated_at = NOW()
        WHERE id = $1 AND worker_id = $2 AND status = 'running'
        RETURNING usage_reserved, user_id, usage_date
      `,
      [job.id, job.workerId, error.slice(0, 500)],
    );
    const failed = result.rows[0];
    if (failed?.usage_reserved) {
      await client.query(
        `
          UPDATE teller_user_daily_code_build_usage
          SET usage_count = GREATEST(usage_count - 1, 0), updated_at = NOW()
          WHERE user_id = $1 AND usage_date = $2
        `,
        [failed.user_id, failed.usage_date],
      );
    }
    await client.query("COMMIT");
    return Boolean(failed);
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function getUserChatData(userId: string): Promise<UserChatData | null> {
  await ensureSchema();
  const result = await getPool().query<{
    history: unknown[];
    usage_month: string;
    usage_count: number;
  }>(
    "SELECT history, usage_month, usage_count FROM teller_user_chat_data WHERE user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  if (!row) return null;

  return {
    history: Array.isArray(row.history) ? row.history : [],
    usageMonth: row.usage_month,
    usageCount: row.usage_count,
  };
}

export async function saveUserChatHistory(
  userId: string,
  history: unknown[],
  retainedHistoryIds: string[],
) {
  await ensureSchema();
  const client = await getPool().connect();
  try {
    await client.query("BEGIN");
    try {
      await client.query(
        `
          INSERT INTO teller_user_chat_data (user_id, usage_month, history, updated_at)
          VALUES ($1, $2, $3::jsonb, NOW())
          ON CONFLICT (user_id) DO UPDATE SET history = EXCLUDED.history, updated_at = NOW()
        `,
        [userId, currentUsageMonth(), JSON.stringify(history)],
      );
      await client.query(
        `
          DELETE FROM teller_chat_media
          WHERE user_id = $1
            AND file_name LIKE 'parallel-image:%'
            AND NOT (history_id = ANY($2::text[]))
        `,
        [userId, retainedHistoryIds],
      );
      await client.query("COMMIT");
    } catch (error) {
      await client.query("ROLLBACK");
      throw error;
    }
  } finally {
    client.release();
  }
}

export async function getUserMemories(userId: string): Promise<UserMemory[]> {
  await ensureSchema();
  const result = await getPool().query<{
    id: string;
    memory: string;
    created_at: Date;
  }>(
    `
      SELECT id, memory, created_at
      FROM teller_user_memories
      WHERE user_id = $1
      ORDER BY created_at DESC, id DESC
      LIMIT $2
    `,
    [userId, MAX_USER_MEMORIES],
  );
  return result.rows.map((row) => ({
    id: row.id,
    memory: row.memory,
    createdAt: row.created_at.toISOString(),
  }));
}

export async function addUserMemory(
  userId: string,
  memory: string,
): Promise<"saved" | "duplicate" | "limit"> {
  await ensureSchema();
  const existing = await getPool().query<{ id: string }>(
    "SELECT id FROM teller_user_memories WHERE user_id = $1 AND lower(memory) = lower($2) LIMIT 1",
    [userId, memory],
  );
  if (existing.rows.length) return "duplicate";

  const count = await getPool().query<{ count: string }>(
    "SELECT COUNT(*)::text AS count FROM teller_user_memories WHERE user_id = $1",
    [userId],
  );
  if (Number(count.rows[0]?.count || 0) >= MAX_USER_MEMORIES) return "limit";

  const result = await getPool().query<{ id: string }>(
    `
      INSERT INTO teller_user_memories (id, user_id, memory)
      VALUES ($1, $2, $3)
      ON CONFLICT DO NOTHING
      RETURNING id
    `,
    [crypto.randomUUID(), userId, memory],
  );
  return result.rows.length ? "saved" : "duplicate";
}

export async function deleteUserMemory(userId: string, memoryId: string) {
  await ensureSchema();
  const result = await getPool().query(
    "DELETE FROM teller_user_memories WHERE user_id = $1 AND id = $2",
    [userId, memoryId],
  );
  return (result.rowCount || 0) > 0;
}

export async function deleteAllUserMemories(userId: string) {
  await ensureSchema();
  const result = await getPool().query(
    "DELETE FROM teller_user_memories WHERE user_id = $1",
    [userId],
  );
  return result.rowCount || 0;
}

export async function saveUserChatMedia(
  userId: string,
  historyId: string,
  fileName: string,
  contentType: string,
  mediaData: Buffer,
) {
  await ensureSchema();
  const mediaId = crypto.randomUUID();
  await getPool().query(
    `
      INSERT INTO teller_chat_media (id, user_id, history_id, file_name, content_type, file_size, media_data)
      VALUES ($1, $2, $3, $4, $5, $6, $7)
    `,
    [mediaId, userId, historyId, fileName, contentType, mediaData.length, mediaData],
  );
  return mediaId;
}

export async function saveUserVoicePrompt(
  userId: string,
  fileName: string,
  contentType: string,
  mediaData: Buffer,
) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_user_voice_prompts (user_id, file_name, content_type, file_size, media_data, updated_at)
      VALUES ($1, $2, $3, $4, $5, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        file_name = EXCLUDED.file_name,
        content_type = EXCLUDED.content_type,
        file_size = EXCLUDED.file_size,
        media_data = EXCLUDED.media_data,
        updated_at = NOW()
    `,
    [userId, fileName, contentType, mediaData.length, mediaData],
  );
}

export async function getUserVoicePrompt(userId: string) {
  await ensureSchema();
  const result = await getPool().query<{
    file_name: string;
    content_type: string;
    file_size: number;
    media_data: Buffer;
  }>(
    "SELECT file_name, content_type, file_size, media_data FROM teller_user_voice_prompts WHERE user_id = $1",
    [userId],
  );
  const row = result.rows[0];
  return row
    ? {
        fileName: row.file_name,
        contentType: row.content_type,
        fileSize: row.file_size,
        mediaData: row.media_data,
      }
    : null;
}

export async function saveSharedVoicePrompt(
  fileName: string,
  contentType: string,
  mediaData: Buffer,
) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_shared_voice_prompt (id, file_name, content_type, file_size, media_data, updated_at)
      VALUES ('shared', $1, $2, $3, $4, NOW())
      ON CONFLICT (id) DO UPDATE SET
        file_name = EXCLUDED.file_name,
        content_type = EXCLUDED.content_type,
        file_size = EXCLUDED.file_size,
        media_data = EXCLUDED.media_data,
        updated_at = NOW()
    `,
    [fileName, contentType, mediaData.length, mediaData],
  );
}

export async function seedSharedVoicePromptIfMissing(
  fileName: string,
  contentType: string,
  mediaData: Buffer,
) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_shared_voice_prompt (id, file_name, content_type, file_size, media_data)
      VALUES ('shared', $1, $2, $3, $4)
      ON CONFLICT (id) DO NOTHING
    `,
    [fileName, contentType, mediaData.length, mediaData],
  );
}

export async function getSharedVoicePrompt() {
  await ensureSchema();
  const result = await getPool().query<{
    file_name: string;
    content_type: string;
    file_size: number;
    media_data: Buffer;
  }>(
    "SELECT file_name, content_type, file_size, media_data FROM teller_shared_voice_prompt WHERE id = 'shared'",
  );
  const row = result.rows[0];
  return row
    ? {
        fileName: row.file_name,
        contentType: row.content_type,
        fileSize: row.file_size,
        mediaData: row.media_data,
      }
    : null;
}

export async function getUserChatMedia(userId: string, mediaId: string) {
  await ensureSchema();
  const result = await getPool().query<{
    file_name: string;
    content_type: string;
    file_size: number;
    media_data: Buffer;
  }>(
    "SELECT file_name, content_type, file_size, media_data FROM teller_chat_media WHERE user_id = $1 AND id = $2",
    [userId, mediaId],
  );
  const row = result.rows[0];
  return row
    ? {
        fileName: row.file_name,
        contentType: row.content_type,
        fileSize: row.file_size,
        mediaData: row.media_data,
      }
    : null;
}

export async function getUserSearchedImageCacheUsage(userId: string, historyId: string) {
  await ensureSchema();
  const result = await getPool().query<{
    image_count: number;
    total_bytes: string;
  }>(
    `
      SELECT COUNT(*)::int AS image_count, COALESCE(SUM(file_size), 0)::text AS total_bytes
      FROM teller_chat_media
      WHERE user_id = $1 AND history_id = $2 AND file_name LIKE 'parallel-image:%'
    `,
    [userId, historyId],
  );
  const row = result.rows[0];
  return {
    imageCount: row?.image_count ?? 0,
    totalBytes: Number(row?.total_bytes ?? 0),
  };
}

export async function getUserGeneratedImages(userId: string, limit: number, offset: number) {
  await ensureSchema();
  const result = await getPool().query<{
    id: string;
    history_id: string;
    created_at: Date;
  }>(
    `
      SELECT id, history_id, created_at
      FROM teller_chat_media
      WHERE user_id = $1 AND file_name = 'generated-image' AND content_type LIKE 'image/%'
      ORDER BY created_at DESC, id DESC
      LIMIT $2 OFFSET $3
    `,
    [userId, limit, offset],
  );

  return result.rows.map((row) => ({
    id: row.id,
    historyId: row.history_id,
    createdAt: row.created_at.toISOString(),
  }));
}

export async function getUserChatFiles(userId: string, limit: number, offset: number) {
  await ensureSchema();
  const result = await getPool().query<{
    id: string;
    history_id: string;
    file_name: string;
    content_type: string;
    file_size: number;
    created_at: Date;
  }>(
    `
      SELECT id, history_id,
        CASE
          WHEN file_name LIKE 'office-word:%' THEN SUBSTRING(file_name FROM 13)
          WHEN file_name LIKE 'excel-mcp:%' THEN SUBSTRING(file_name FROM 11)
          WHEN file_name LIKE 'excel-upload:%' THEN SUBSTRING(file_name FROM 14)
          WHEN file_name LIKE 'documentero:%' THEN SUBSTRING(file_name FROM 13)
          WHEN file_name LIKE 'powerpoint-mcp:%' THEN SUBSTRING(file_name FROM 15)
          WHEN file_name LIKE 'powerpoint-upload:%' THEN SUBSTRING(file_name FROM 19)
          WHEN file_name LIKE 'code-generator:%' THEN SUBSTRING(file_name FROM 16)
          ELSE file_name
        END AS file_name,
        content_type, file_size, created_at
      FROM teller_chat_media
      WHERE user_id = $1 AND (
        content_type IN (
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'application/zip'
        ) OR LOWER(file_name) LIKE '%.pdf' OR LOWER(file_name) LIKE '%.docx' OR LOWER(file_name) LIKE '%.xlsx' OR LOWER(file_name) LIKE '%.pptx' OR LOWER(file_name) LIKE '%.zip'
      )
      ORDER BY created_at DESC, id DESC
      LIMIT $2 OFFSET $3
    `,
    [userId, limit, offset],
  );
  return result.rows.map((row) => ({
    id: row.id,
    historyId: row.history_id,
    fileName: row.file_name,
    contentType: row.content_type,
    fileSize: row.file_size,
    createdAt: row.created_at.toISOString(),
  }));
}

export async function deleteUserChatFile(userId: string, mediaId: string) {
  await ensureSchema();
  const result = await getPool().query(
    `
      DELETE FROM teller_chat_media
      WHERE user_id = $1 AND id = $2 AND (
        content_type IN (
          'application/pdf',
          'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'application/vnd.openxmlformats-officedocument.presentationml.presentation',
          'application/zip'
        ) OR LOWER(file_name) LIKE '%.pdf' OR LOWER(file_name) LIKE '%.docx' OR LOWER(file_name) LIKE '%.xlsx' OR LOWER(file_name) LIKE '%.pptx' OR LOWER(file_name) LIKE '%.zip'
      )
    `,
    [userId, mediaId],
  );
  return (result.rowCount || 0) > 0;
}

export async function getUserGeneratedImage(userId: string, mediaId: string) {
  await ensureSchema();
  const result = await getPool().query<{
    content_type: string;
    media_data: Buffer;
  }>(
    `
      SELECT content_type, media_data
      FROM teller_chat_media
      WHERE user_id = $1 AND id = $2 AND file_name = 'generated-image'
        AND content_type LIKE 'image/%'
    `,
    [userId, mediaId],
  );
  const row = result.rows[0];
  return row
    ? { contentType: row.content_type, mediaData: row.media_data }
    : null;
}

export async function getUserChatImage(userId: string, mediaId: string) {
  await ensureSchema();
  const result = await getPool().query<{
    content_type: string;
    media_data: Buffer;
  }>(
    `
      SELECT content_type, media_data
      FROM teller_chat_media
      WHERE user_id = $1 AND id = $2
        AND content_type IN ('image/jpeg', 'image/png', 'image/webp')
    `,
    [userId, mediaId],
  );
  const row = result.rows[0];
  return row
    ? { contentType: row.content_type, mediaData: row.media_data }
    : null;
}

export async function deleteUserGeneratedImage(userId: string, mediaId: string) {
  await ensureSchema();
  const result = await getPool().query(
    `
      DELETE FROM teller_chat_media
      WHERE user_id = $1 AND id = $2 AND file_name = 'generated-image'
        AND content_type LIKE 'image/%'
    `,
    [userId, mediaId],
  );
  return (result.rowCount || 0) > 0;
}

export async function saveUserUsage(userId: string, usageCount: number, usageMonth = currentUsageMonth()) {
  await ensureSchema();
  await getPool().query(
    `
      INSERT INTO teller_user_chat_data (user_id, usage_month, usage_count, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        usage_month = EXCLUDED.usage_month,
        usage_count = EXCLUDED.usage_count,
        updated_at = NOW()
    `,
    [userId, usageMonth, usageCount],
  );
}

export async function incrementUserUsage(userId: string, increment = 1) {
  if (!Number.isInteger(increment) || increment < 1) {
    throw new Error("Usage increment must be a positive integer.");
  }
  await ensureSchema();
  const usageMonth = currentUsageMonth();
  const result = await getPool().query<{ usage_count: number }>(
    `
      INSERT INTO teller_user_chat_data (user_id, usage_month, usage_count, updated_at)
      VALUES ($1, $2, $3, NOW())
      ON CONFLICT (user_id) DO UPDATE SET
        usage_month = EXCLUDED.usage_month,
        usage_count = CASE
          WHEN teller_user_chat_data.usage_month = EXCLUDED.usage_month
            THEN teller_user_chat_data.usage_count + EXCLUDED.usage_count
          ELSE EXCLUDED.usage_count
        END,
        updated_at = NOW()
      RETURNING usage_count
    `,
    [userId, usageMonth, increment],
  );
  return result.rows[0].usage_count;
}

export function getCurrentUsageMonth() {
  return currentUsageMonth();
}