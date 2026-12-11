-- Initial schema. Every table that holds user data carries user_id directly so every query can
-- filter on it without relying on a join someone might forget (R2).

-- Extensions live in public so throwaway test schemas can still use the types.
CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;

CREATE TABLE users (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email         citext NOT NULL UNIQUE,
  password_hash text NOT NULL,
  created_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE documents (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id             uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title               text NOT NULL,
  created_at          timestamptz NOT NULL DEFAULT now(),
  summary             text,
  suggested_questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  injection_flag      boolean NOT NULL DEFAULT false
);
CREATE INDEX documents_user_idx ON documents(user_id);

CREATE TABLE document_versions (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  version_no  int  NOT NULL,
  filename    text NOT NULL,
  mime        text NOT NULL,
  sha256      text NOT NULL,
  size_bytes  int  NOT NULL,
  page_count  int,
  -- Original bytes live in the DB, so deleting a document is one atomic transaction (R6).
  file_bytes  bytea NOT NULL,
  status      text NOT NULL DEFAULT 'processing' CHECK (status IN ('processing', 'ready', 'failed')),
  error       text,
  is_active   boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (document_id, version_no)
);
-- At most ONE active version per document: the database enforces R3, not just the code.
CREATE UNIQUE INDEX document_versions_one_active ON document_versions(document_id) WHERE is_active;
CREATE INDEX document_versions_user_idx ON document_versions(user_id);

CREATE TABLE chunks (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  version_id  uuid NOT NULL REFERENCES document_versions(id) ON DELETE CASCADE,
  document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  page        int  NOT NULL,
  chunk_index int  NOT NULL,
  content     text NOT NULL,
  is_ocr      boolean NOT NULL DEFAULT false,
  embedding   vector(768),
  tsv         tsvector GENERATED ALWAYS AS (to_tsvector('english', content)) STORED
);
CREATE INDEX chunks_user_idx ON chunks(user_id);
CREATE INDEX chunks_version_idx ON chunks(version_id);
CREATE INDEX chunks_tsv_idx ON chunks USING gin(tsv);
CREATE INDEX chunks_embedding_idx ON chunks USING hnsw (embedding vector_cosine_ops);

CREATE TABLE conversations (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  title      text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX conversations_user_idx ON conversations(user_id);

CREATE TABLE messages (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  conversation_id uuid NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  user_id         uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  role            text NOT NULL CHECK (role IN ('user', 'assistant')),
  content         text NOT NULL,
  citations       jsonb NOT NULL DEFAULT '[]'::jsonb,
  -- Passages suggested alongside a refusal; also cleared on redaction.
  closest         jsonb NOT NULL DEFAULT '[]'::jsonb,
  status          text NOT NULL DEFAULT 'ok' CHECK (status IN ('ok', 'refused', 'redacted')),
  created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX messages_conversation_idx ON messages(conversation_id, created_at);

-- Which documents an assistant message drew on (cited OR suggested), so deleting a document
-- can find and redact every message that exposed its text (R6).
CREATE TABLE message_sources (
  message_id  uuid NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  document_id uuid NOT NULL,
  PRIMARY KEY (message_id, document_id)
);
CREATE INDEX message_sources_document_idx ON message_sources(document_id);
