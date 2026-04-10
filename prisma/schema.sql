-- ============================================================================
-- LENKEO – FULL DATABASE SCHEMA (ULTIMATE POSTGRESQL VERSION)
-- ============================================================================

-- ──────────────────────────────── EXTENSIONS ────────────────────────────────
CREATE EXTENSION IF NOT EXISTS "pgcrypto";    -- gen_random_uuid()

-- ─────────────────────────────── ENUM TYPES ────────────────────────────────

CREATE TYPE session_status     AS ENUM ('OPEN', 'LOCK', 'COMPLETED', 'CANCELLED');
CREATE TYPE visibility         AS ENUM ('PUBLIC', 'PRIVATE', 'FRIENDS');
CREATE TYPE member_status      AS ENUM ('PENDING', 'ACCEPTED', 'REJECTED', 'LEFT', 'KICKED');
CREATE TYPE debt_status        AS ENUM ('UNPAID', 'PAID');
CREATE TYPE payment_method     AS ENUM ('CASH', 'BANK_TRANSFER', 'WALLET');
CREATE TYPE receive_method     AS ENUM ('WALLET', 'BANK');
CREATE TYPE transaction_type   AS ENUM ('DEPOSIT', 'WITHDRAW', 'DEBT_PAYMENT');
CREATE TYPE transaction_status AS ENUM ('PENDING', 'SUCCESS', 'FAILED');
CREATE TYPE friendship_status  AS ENUM ('PENDING', 'ACCEPTED', 'BLOCKED');
CREATE TYPE chat_type          AS ENUM ('DM', 'GROUP');
CREATE TYPE message_type       AS ENUM ('TEXT', 'IMAGE', 'VIDEO', 'SYSTEM');
CREATE TYPE message_status     AS ENUM ('SENT', 'FAILED');
CREATE TYPE skill_level        AS ENUM ('CASUAL', 'BEGINNER', 'INTERMEDIATE', 'UPPER_INTERMEDIATE', 'SEMI_PRO', 'PROFESSIONAL');
CREATE TYPE noti_type          AS ENUM (
  'PAYMENT_RECEIVED', 'PAYMENT_DEBT',
  'SESSION_REQUEST', 'SESSION_INVITE', 'SESSION_ACCEPTED',
  'SESSION_UPDATE', 'SESSION_COMPLETED', 'SESSION_KICKED',
  'SESSION_TOMORROW', 'SESSION_SOON',
  'FRIEND_REQUEST', 'SYSTEM'
);
CREATE TYPE payment_order_status AS ENUM ('PENDING', 'PAID', 'CANCELLED', 'FAILED');
CREATE TYPE payment_order_purpose AS ENUM ('DEPOSIT', 'DEBT_PAYMENT', 'WITHDRAW');
CREATE TYPE payment_order_direction AS ENUM ('IN', 'OUT');
-- ═══════════════════════════════════════════════════════════════════════════
-- 1. USERS DOMAIN
-- ═══════════════════════════════════════════════════════════════════════════

-- Core identity table. Read on almost every request (auth, profile display,
-- chat member sync). Keep only fields that are:
--   • stable (rarely written after registration), OR
--   • required during authentication without an extra JOIN.
-- High-frequency counters (balance, loyalty_score, session counts) live in
-- user_stats to avoid lock contention here. User preferences live in
-- user_settings to keep this table lean.
CREATE TABLE users (
  id                 UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  google_id          TEXT UNIQUE,
  email              TEXT NOT NULL UNIQUE,
  password_hash      TEXT,
  is_admin           BOOLEAN NOT NULL DEFAULT FALSE,

  -- Public profile (denormalized into sessions / chat_members on update)
  first_name         TEXT NOT NULL,
  last_name          TEXT NOT NULL,
  avatar_url         TEXT DEFAULT '',
  dob                DATE,
  description        TEXT DEFAULT '',
  phone_no           TEXT,

  -- Location (used for session matching/discovery)
  city               TEXT,
  favorite_districts TEXT[] DEFAULT '{}',

  -- Social links (flexible JSONB, e.g. {"Facebook": "...", "Tiktok": "..."})
  socials            JSONB DEFAULT '{}',

  -- Security (kept here: needed during auth flow, a JOIN would add latency)
  two_fa_enabled     BOOLEAN NOT NULL DEFAULT FALSE,
  two_fa_secret      TEXT,

  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_users_email     ON users (email);
CREATE INDEX idx_users_google_id ON users (google_id) WHERE google_id IS NOT NULL;

CREATE TABLE user_hobbies (
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  hobby_name TEXT NOT NULL,
  PRIMARY KEY (user_id, hobby_name)
);

CREATE TABLE bank_accounts (
  id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  bank_name    TEXT NOT NULL,
  account_no   TEXT NOT NULL,
  account_name TEXT NOT NULL,
  is_default   BOOLEAN NOT NULL DEFAULT FALSE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT NOT NULL UNIQUE,
  device_info TEXT NOT NULL DEFAULT 'unknown',
  ip_address  INET,
  location    TEXT,
  last_active TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 2. SESSIONS (KÈO)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE sessions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  host_id        UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,

  -- Denormalized
  host_name      TEXT NOT NULL,
  host_avatar    TEXT,

  -- Info
  title          TEXT NOT NULL,
  hobby          TEXT NOT NULL,
  description    TEXT DEFAULT '',
  thumbnail      TEXT DEFAULT '',

  -- Settings
  visibility     visibility NOT NULL DEFAULT 'PRIVATE',
  status         session_status NOT NULL DEFAULT 'OPEN',
  skill_min      skill_level NOT NULL DEFAULT 'CASUAL',
  skill_max      skill_level,

  -- Schedule
  session_date   DATE NOT NULL,
  start_time     INT NOT NULL, -- Minutes since midnight
  end_time       INT NOT NULL,
  slots          INT NOT NULL CHECK (slots > 0),
  current_slots  INT NOT NULL DEFAULT 0 CHECK (current_slots >= 0 AND current_slots <= slots),

  -- Location
  dest_name      TEXT NOT NULL,
  addr_no_street TEXT,
  district       TEXT NOT NULL,
  city           TEXT NOT NULL,
  map_url        TEXT,

  -- Finance
  deposit        BIGINT DEFAULT 0,

  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  
  CONSTRAINT chk_time CHECK (end_time > start_time)
);

CREATE INDEX idx_sessions_date   ON sessions (session_date);
CREATE INDEX idx_sessions_city   ON sessions (city, district);

CREATE TABLE session_media (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  media_url  TEXT NOT NULL,
  sort_order INT NOT NULL DEFAULT 0,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE session_fees (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  fee_name   TEXT NOT NULL,
  amount     BIGINT NOT NULL CHECK (amount >= 0),
  UNIQUE (session_id, fee_name)
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 3. SESSION MEMBERS & MEDIA
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE session_members (
  session_id   UUID NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  is_host      BOOLEAN NOT NULL DEFAULT FALSE,
  status       member_status NOT NULL DEFAULT 'PENDING',

  -- Denormalized
  display_name TEXT NOT NULL,
  avatar_url   TEXT,
  skill_level  skill_level NOT NULL DEFAULT 'CASUAL',

  requested_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  joined_at    TIMESTAMPTZ,

  PRIMARY KEY (session_id, user_id)
);

-- Bổ sung Album ảnh/video cho thành viên (Từ V2)
CREATE TABLE session_member_media (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  UUID NOT NULL,
  user_id     UUID NOT NULL,
  url         TEXT NOT NULL,
  type        TEXT NOT NULL DEFAULT 'IMAGE' CHECK (type IN ('IMAGE', 'VIDEO')),
  uploaded_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  FOREIGN KEY (session_id, user_id) REFERENCES session_members(session_id, user_id) ON DELETE CASCADE
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 4. SOCIAL (FRIENDSHIPS & QUOTES)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE friendships (
  requester_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  receiver_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  chat_id      UUID, -- Sẽ set FK sau khi tạo bảng chats
  status       friendship_status NOT NULL DEFAULT 'PENDING',
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (requester_id, receiver_id),
  CHECK (requester_id <> receiver_id)
);

-- Prevent (A→B) and (B→A) from coexisting as separate rows
CREATE UNIQUE INDEX idx_friendships_unordered_pair
  ON friendships (LEAST(requester_id, receiver_id), GREATEST(requester_id, receiver_id));

-- Receiver lookup ("friend requests for me" queries)
CREATE INDEX idx_friendships_receiver ON friendships (receiver_id);

-- Bổ sung Tường lưu bút (Từ V2)
CREATE TABLE quotes (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  author_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  profile_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content     TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 5. CHATS & MESSAGES
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE chats (
  id               UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type             chat_type NOT NULL,
  group_name       TEXT,
  group_avatar     TEXT,

  -- Denormalized
  last_sender_id   UUID,
  last_sender_name TEXT,
  last_content     TEXT,
  last_msg_type    message_type,
  last_msg_sent_at TIMESTAMPTZ,

  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE friendships ADD CONSTRAINT fk_friendships_chat FOREIGN KEY (chat_id) REFERENCES chats(id) ON DELETE SET NULL;

CREATE TABLE chat_members (
  chat_id      UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  user_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  display_name TEXT NOT NULL,
  avatar_url   TEXT,
  is_admin     BOOLEAN NOT NULL DEFAULT FALSE,
  unread_count INT NOT NULL DEFAULT 0,
  joined_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (chat_id, user_id)
);

CREATE TABLE messages (
  id         UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  chat_id    UUID NOT NULL REFERENCES chats(id) ON DELETE CASCADE,
  sender_id  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  content    TEXT NOT NULL DEFAULT '',
  media_url  TEXT,
  type       message_type NOT NULL DEFAULT 'TEXT',
  status     message_status NOT NULL DEFAULT 'SENT',
  reply_to   UUID REFERENCES messages(id) ON DELETE SET NULL,
  is_deleted BOOLEAN NOT NULL DEFAULT FALSE,
  deleted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE message_read_receipts (
  message_id UUID NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  user_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  read_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (message_id, user_id)
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 6. FINANCE (DEBTS & TRANSACTIONS)
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE debts (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id  UUID REFERENCES sessions(id) ON DELETE SET NULL,
  creditor_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  debtor_id   UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  amount      BIGINT NOT NULL CHECK (amount > 0),
  note        TEXT NOT NULL DEFAULT '',
  status      debt_status NOT NULL DEFAULT 'UNPAID',
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CHECK (creditor_id <> debtor_id)
);

CREATE TABLE transactions (
  id             UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  type           transaction_type NOT NULL,
  debt_id        UUID REFERENCES debts(id) ON DELETE SET NULL,
  payer_id       UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  receiver_id    UUID REFERENCES users(id) ON DELETE SET NULL,

  amount         BIGINT NOT NULL CHECK (amount > 0),
  payment_method payment_method NOT NULL,
  note           TEXT NOT NULL DEFAULT '',
  balance_after  BIGINT,
  status         transaction_status NOT NULL DEFAULT 'PENDING',
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- debt_id may only be set for DEBT_PAYMENT (SET NULL on cascade so we allow NULL even then)
  CONSTRAINT chk_debt_id_type CHECK (debt_id IS NULL OR type = 'DEBT_PAYMENT'),
  -- balance_after is only meaningful for WALLET transactions
  CONSTRAINT chk_balance_after CHECK (payment_method = 'WALLET' OR balance_after IS NULL)
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 7. NOTIFICATIONS & SETTINGS
-- ═══════════════════════════════════════════════════════════════════════════

CREATE TABLE notifications (
  id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  receiver_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  sender_id   UUID REFERENCES users(id) ON DELETE SET NULL,
  type        noti_type NOT NULL,
  title       TEXT NOT NULL,
  message     TEXT NOT NULL,
  related_id  UUID,
  link        TEXT,
  is_read     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE TABLE user_notification_settings (
  user_id              UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  -- Payments & Finance
  payment_received     BOOLEAN NOT NULL DEFAULT TRUE,
  payment_debt         BOOLEAN NOT NULL DEFAULT TRUE,

  -- Social & Friends
  friend_request       BOOLEAN NOT NULL DEFAULT TRUE,

  -- Sessions & Activities
  session_request      BOOLEAN NOT NULL DEFAULT TRUE,
  session_invite       BOOLEAN NOT NULL DEFAULT TRUE,
  session_accepted     BOOLEAN NOT NULL DEFAULT TRUE,
  session_update       BOOLEAN NOT NULL DEFAULT TRUE,
  session_completed    BOOLEAN NOT NULL DEFAULT TRUE,
  session_kicked       BOOLEAN NOT NULL DEFAULT TRUE,
  session_tomorrow     BOOLEAN NOT NULL DEFAULT TRUE,
  session_soon         BOOLEAN NOT NULL DEFAULT TRUE
);

-- All user-controlled preferences. Written only when the user explicitly
-- changes a setting — low write frequency, no contention risk. Kept separate
-- from users so the identity row stays lean. Location preferences live here
-- (not users) because they are user choices, not identity facts.
CREATE TABLE user_settings (
  user_id            UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  -- App preferences
  theme              TEXT NOT NULL DEFAULT 'system' CHECK (theme IN ('light', 'dark', 'system')),
  language           TEXT NOT NULL DEFAULT 'vi' CHECK (language IN ('vi', 'en')),
  timezone           TEXT NOT NULL DEFAULT 'Asia/Ho_Chi_Minh',

  -- Finance preferences
  auto_pay           BOOLEAN NOT NULL DEFAULT FALSE,
  receive_method     receive_method NOT NULL DEFAULT 'WALLET',

  -- Visibility preferences (moved from users: these are choices, not identity)
  show_phone         visibility NOT NULL DEFAULT 'PUBLIC',
  show_email         visibility NOT NULL DEFAULT 'PUBLIC',

  updated_at         TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 8. ANALYTICS (STATS)
-- ═══════════════════════════════════════════════════════════════════════════

-- High-frequency write target — kept separate from users deliberately.
-- balance is updated on every wallet transaction; loyalty_score on every
-- session completion; session counters on every join/leave/host event.
-- Isolating these here means the fn_process_transaction trigger's FOR UPDATE
-- lock hits this row instead of the profile row, so profile reads are never
-- blocked by concurrent payments or session activity.
CREATE TABLE user_stats (
  user_id         UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,

  -- Wallet (moved from users: written on every transaction)
  balance         BIGINT NOT NULL DEFAULT 0 CHECK (balance >= 0),

  -- Loyalty (moved from users: updated on session completion events)
  loyalty_score   SMALLINT NOT NULL DEFAULT 0 CHECK (loyalty_score BETWEEN 0 AND 100),

  -- Session counters (maintained by triggers fn_update_sessions_joined/hosted)
  sessions_joined INT NOT NULL DEFAULT 0,
  sessions_hosted INT NOT NULL DEFAULT 0,

  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═══════════════════════════════════════════════════════════════════════════
-- 9. PAYMENT ORDERS
-- ═════════════════════════════════════════════════════════════════════════

CREATE TABLE payment_orders (
  id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id         UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  order_code      BIGINT NOT NULL UNIQUE,
  amount          BIGINT NOT NULL CHECK (amount > 0),
  description     TEXT NOT NULL,
  status          payment_order_status NOT NULL DEFAULT 'PENDING',
  purpose         payment_order_purpose NOT NULL DEFAULT 'DEPOSIT',
  direction       payment_order_direction NOT NULL DEFAULT 'IN',

  -- PayOS Payment Link fields (direction = IN)
  payment_link_id TEXT,
  checkout_url    TEXT,

  -- PayOS Payout fields (direction = OUT)
  payout_id       TEXT,

  -- Routing: who should ultimately receive the money
  receiver_id     UUID REFERENCES users(id) ON DELETE SET NULL,
  debt_id         UUID REFERENCES debts(id) ON DELETE SET NULL,

  -- Bank reference from PayOS webhook
  transaction_ref TEXT,
  -- FK to internal ledger Transaction
  transaction_id  UUID UNIQUE REFERENCES transactions(id) ON DELETE SET NULL,
  paid_at         TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ═════════════════════════════════════════════════════════════════════════
-- 10. INDEXES
-- ═══════════════════════════════════════════════════════════════════════════

-- Messages: primary read path (paginated chat history)
CREATE INDEX idx_messages_chat_created  ON messages (chat_id, created_at DESC);
CREATE INDEX idx_messages_sender        ON messages (sender_id);

-- Chat members: inbox query (all chats for a user)
CREATE INDEX idx_chat_members_user      ON chat_members (user_id);

-- Session members: "my sessions" queries
CREATE INDEX idx_session_members_user   ON session_members (user_id);

-- Notifications: unread feed per user
CREATE INDEX idx_notifications_receiver ON notifications (receiver_id, is_read, created_at DESC);

-- Debts: dashboard lookups
CREATE INDEX idx_debts_debtor_status    ON debts (debtor_id, status);
CREATE INDEX idx_debts_creditor_status  ON debts (creditor_id, status);

-- Transactions: per-user history
CREATE INDEX idx_transactions_payer     ON transactions (payer_id, created_at DESC);

-- Refresh tokens: lookup by user (logout / token rotation)
CREATE INDEX idx_refresh_tokens_user                  ON refresh_tokens (user_id);
CREATE UNIQUE INDEX uq_refresh_tokens_user_device     ON refresh_tokens (user_id, device_info);

-- Payment orders: per-user history
CREATE INDEX idx_payment_orders_user    ON payment_orders (user_id, created_at DESC);

-- ═══════════════════════════════════════════════════════════════════════════
-- 11. TRIGGERS (DATA INTEGRITY & AUTOMATION)
-- ═══════════════════════════════════════════════════════════════════════════

-- (1) Sync Profile
CREATE OR REPLACE FUNCTION fn_sync_user_profile() RETURNS TRIGGER AS $$
BEGIN
  IF OLD.first_name IS DISTINCT FROM NEW.first_name OR OLD.last_name IS DISTINCT FROM NEW.last_name OR OLD.avatar_url IS DISTINCT FROM NEW.avatar_url THEN
    UPDATE sessions SET host_name = NEW.first_name || ' ' || NEW.last_name, host_avatar = NEW.avatar_url WHERE host_id = NEW.id;
    UPDATE session_members SET display_name = NEW.first_name || ' ' || NEW.last_name, avatar_url = NEW.avatar_url WHERE user_id = NEW.id;
    UPDATE chat_members SET display_name = NEW.first_name || ' ' || NEW.last_name, avatar_url = NEW.avatar_url WHERE user_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sync_user_profile BEFORE UPDATE ON users FOR EACH ROW EXECUTE FUNCTION fn_sync_user_profile();

-- (2) Auto-count slots
CREATE OR REPLACE FUNCTION fn_update_session_slots() RETURNS TRIGGER AS $$
DECLARE v_delta INT := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'ACCEPTED' THEN v_delta := 1; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status != 'ACCEPTED' AND NEW.status = 'ACCEPTED' THEN v_delta := 1;
    ELSIF OLD.status = 'ACCEPTED' AND NEW.status != 'ACCEPTED' THEN v_delta := -1;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status = 'ACCEPTED' THEN v_delta := -1; END IF;
  END IF;
  IF v_delta = 1 THEN
    -- Atomic increment with overflow guard — raises if session is already full
    UPDATE sessions
    SET current_slots = current_slots + 1
    WHERE id = COALESCE(NEW.session_id, OLD.session_id)
      AND current_slots < slots;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Session % is full', COALESCE(NEW.session_id, OLD.session_id);
    END IF;
  ELSIF v_delta = -1 THEN
    UPDATE sessions
    SET current_slots = current_slots - 1
    WHERE id = COALESCE(NEW.session_id, OLD.session_id);
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_update_session_slots_insert AFTER INSERT ON session_members FOR EACH ROW EXECUTE FUNCTION fn_update_session_slots();
CREATE TRIGGER trg_update_session_slots_update AFTER UPDATE ON session_members FOR EACH ROW EXECUTE FUNCTION fn_update_session_slots();
CREATE TRIGGER trg_update_session_slots_delete AFTER DELETE ON session_members FOR EACH ROW EXECUTE FUNCTION fn_update_session_slots();

-- (3) Chat Sync
CREATE OR REPLACE FUNCTION fn_sync_chat_on_message() RETURNS TRIGGER AS $$
BEGIN
  UPDATE chats SET last_sender_id = NEW.sender_id, last_sender_name = (SELECT first_name || ' ' || last_name FROM users WHERE id = NEW.sender_id), last_content = NEW.content, last_msg_type = NEW.type, last_msg_sent_at = NEW.created_at WHERE id = NEW.chat_id;
  UPDATE chat_members SET unread_count = unread_count + 1 WHERE chat_id = NEW.chat_id AND user_id != NEW.sender_id;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sync_chat_on_message AFTER INSERT ON messages FOR EACH ROW EXECUTE FUNCTION fn_sync_chat_on_message();

-- (4) Automated Ledger
CREATE OR REPLACE FUNCTION fn_process_transaction() RETURNS TRIGGER AS $$
DECLARE
  v_debt_record debts%ROWTYPE;
  v_balance     BIGINT;
BEGIN
  IF NEW.status != 'SUCCESS' THEN RETURN NEW; END IF;
  IF TG_OP = 'UPDATE' AND OLD.status = 'SUCCESS' THEN RETURN NEW; END IF;

  IF NEW.type = 'DEPOSIT' AND NEW.payment_method = 'WALLET' THEN
    INSERT INTO user_stats (user_id, balance) VALUES (NEW.payer_id, NEW.amount)
    ON CONFLICT (user_id) DO UPDATE SET balance = user_stats.balance + NEW.amount
    RETURNING balance INTO v_balance;
    -- Snapshot the payer's resulting balance onto the transaction row
    UPDATE transactions SET balance_after = v_balance WHERE id = NEW.id;

  ELSIF NEW.type = 'WITHDRAW' AND NEW.payment_method = 'WALLET' THEN
    -- Lock the stats row to prevent concurrent overdraft
    SELECT balance INTO v_balance FROM user_stats WHERE user_id = NEW.payer_id FOR UPDATE;
    -- FIX #1: NULL guard — a missing user_stats row means balance = 0
    IF v_balance IS NULL OR v_balance < NEW.amount THEN
      RAISE EXCEPTION 'Insufficient balance: user % has %, needs %',
        NEW.payer_id, COALESCE(v_balance, 0), NEW.amount;
    END IF;
    UPDATE user_stats SET balance = balance - NEW.amount WHERE user_id = NEW.payer_id
    RETURNING balance INTO v_balance;
    UPDATE transactions SET balance_after = v_balance WHERE id = NEW.id;
  END IF;

  IF NEW.debt_id IS NOT NULL THEN
    SELECT * INTO v_debt_record FROM debts WHERE id = NEW.debt_id;
    IF FOUND THEN
      IF NEW.payment_method = 'WALLET' THEN
        -- Lock debtor stats row before deducting
        SELECT balance INTO v_balance FROM user_stats WHERE user_id = v_debt_record.debtor_id FOR UPDATE;
        -- FIX #1: NULL guard — a missing user_stats row means balance = 0
        IF v_balance IS NULL OR v_balance < NEW.amount THEN
          RAISE EXCEPTION 'Insufficient balance for debt payment: user % has %, needs %',
            v_debt_record.debtor_id, COALESCE(v_balance, 0), NEW.amount;
        END IF;
        UPDATE user_stats SET balance = balance - NEW.amount WHERE user_id = v_debt_record.debtor_id
        RETURNING balance INTO v_balance;
        -- Snapshot the debtor's (payer's) resulting balance
        UPDATE transactions SET balance_after = v_balance WHERE id = NEW.id;
        INSERT INTO user_stats (user_id, balance) VALUES (v_debt_record.creditor_id, NEW.amount)
        ON CONFLICT (user_id) DO UPDATE SET balance = user_stats.balance + NEW.amount;
      END IF;
      UPDATE debts SET status = 'PAID' WHERE id = NEW.debt_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_process_transaction_insert AFTER INSERT ON transactions FOR EACH ROW EXECUTE FUNCTION fn_process_transaction();
CREATE TRIGGER trg_process_transaction_update AFTER UPDATE ON transactions FOR EACH ROW EXECUTE FUNCTION fn_process_transaction();

-- (5) Track sessions joined per user (non-host members only)
CREATE OR REPLACE FUNCTION fn_update_sessions_joined() RETURNS TRIGGER AS $$
DECLARE v_delta INT := 0;
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'ACCEPTED' AND NEW.is_host = FALSE THEN v_delta := 1; END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status != 'ACCEPTED' AND NEW.status = 'ACCEPTED' AND NEW.is_host = FALSE THEN v_delta := 1;
    ELSIF OLD.status = 'ACCEPTED' AND NEW.status != 'ACCEPTED' AND OLD.is_host = FALSE THEN v_delta := -1;
    END IF;
  ELSIF TG_OP = 'DELETE' THEN
    IF OLD.status = 'ACCEPTED' AND OLD.is_host = FALSE THEN v_delta := -1; END IF;
  END IF;
  IF v_delta != 0 THEN
    INSERT INTO user_stats (user_id, sessions_joined, updated_at)
    VALUES (COALESCE(NEW.user_id, OLD.user_id), GREATEST(0, v_delta), now())
    ON CONFLICT (user_id) DO UPDATE
      SET sessions_joined = GREATEST(0, user_stats.sessions_joined + v_delta),
          updated_at = now();
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sessions_joined_insert AFTER INSERT ON session_members FOR EACH ROW EXECUTE FUNCTION fn_update_sessions_joined();
CREATE TRIGGER trg_sessions_joined_update AFTER UPDATE ON session_members FOR EACH ROW EXECUTE FUNCTION fn_update_sessions_joined();
CREATE TRIGGER trg_sessions_joined_delete AFTER DELETE ON session_members FOR EACH ROW EXECUTE FUNCTION fn_update_sessions_joined();

-- (6) Track sessions hosted per user; decrement when host cancels
CREATE OR REPLACE FUNCTION fn_update_sessions_hosted() RETURNS TRIGGER AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO user_stats (user_id, sessions_hosted, updated_at)
    VALUES (NEW.host_id, 1, now())
    ON CONFLICT (user_id) DO UPDATE
      SET sessions_hosted = user_stats.sessions_hosted + 1,
          updated_at = now();
  ELSIF TG_OP = 'UPDATE' THEN
    IF OLD.status != 'CANCELLED' AND NEW.status = 'CANCELLED' THEN
      UPDATE user_stats
      SET sessions_hosted = GREATEST(0, sessions_hosted - 1),
          updated_at = now()
      WHERE user_id = NEW.host_id;
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_sessions_hosted_insert AFTER INSERT ON sessions FOR EACH ROW EXECUTE FUNCTION fn_update_sessions_hosted();
CREATE TRIGGER trg_sessions_hosted_update AFTER UPDATE ON sessions FOR EACH ROW EXECUTE FUNCTION fn_update_sessions_hosted();