// Shared contracts between the API and the web app.
// Zod schemas validate input on the server; the inferred types keep the client honest.
import { z } from 'zod';

export const REFUSAL_MESSAGE = "I couldn't find this in your documents.";
export const REDACTED_MESSAGE = 'This answer was removed because a source document was deleted.';

// ---------- Auth ----------
export const credentialsSchema = z.object({
  email: z
    .email()
    .max(254)
    .transform((e) => e.trim().toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters').max(200),
});
export type Credentials = z.infer<typeof credentialsSchema>;

export interface PublicUser {
  id: string;
  email: string;
}

// ---------- Documents ----------
export type VersionStatus = 'processing' | 'ready' | 'failed';

export interface VersionSummary {
  id: string;
  versionNo: number;
  filename: string;
  status: VersionStatus;
  error: string | null;
  isActive: boolean;
  pageCount: number | null;
  sizeBytes: number;
  createdAt: string;
}

export interface DocumentSummary {
  id: string;
  title: string;
  createdAt: string;
  summary: string | null;
  suggestedQuestions: string[];
  injectionFlag: boolean;
  /** The version answers come from (null until the first version is ready). */
  activeVersion: VersionSummary | null;
  /** Newest version, which may still be processing or may have failed. */
  latestVersion: VersionSummary | null;
}

export interface DocumentDetail extends DocumentSummary {
  versions: VersionSummary[];
}

export const uploadFieldsSchema = z.object({
  documentId: z.uuid().optional(),
  forceNew: z
    .enum(['true', 'false'])
    .optional()
    .transform((v) => v === 'true'),
});

export interface ChunkView {
  id: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNo: number;
  page: number;
  content: string;
  isOcr: boolean;
}

// ---------- Chat ----------
export interface Citation {
  /** 1-based marker number used as [n] in the answer text. */
  n: number;
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNo: number;
  page: number;
  quote: string;
  isOcr: boolean;
}

/** A passage we show when we refuse, so the user still has somewhere to look. */
export interface ClosestPassage {
  chunkId: string;
  documentId: string;
  documentTitle: string;
  versionId: string;
  versionNo: number;
  page: number;
  preview: string;
}

export type MessageStatus = 'ok' | 'refused' | 'redacted';

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  citations: Citation[];
  closestPassages: ClosestPassage[];
  status: MessageStatus;
  createdAt: string;
}

export interface Conversation {
  id: string;
  title: string;
  createdAt: string;
}

export const askSchema = z.object({
  question: z.string().trim().min(1, 'Ask a question').max(2000),
});

export const deleteAccountSchema = z.object({
  password: z.string().min(1, 'Enter your password to confirm'),
});

export const createConversationSchema = z.object({
  title: z.string().trim().max(120).optional(),
});
