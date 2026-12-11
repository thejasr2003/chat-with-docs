import crypto from 'node:crypto';
import { Router } from 'express';
import multer from 'multer';
import { z } from 'zod';
import { REDACTED_MESSAGE, uploadFieldsSchema } from '@cwd/shared';
import { requireAuth, uid } from '../auth/middleware';
import { HttpError, notFound } from '../errors';
import { detectFileKind } from '../ingest/filetype';
import { uploadLimiter } from '../rate-limit';
import { enqueue } from '../ingest/queue';
import {
  addVersion,
  createDocumentWithVersion,
  deleteDocument,
  deleteVersion,
  findCurrentVersionBySha,
  getChunk,
  getDocument,
  listDocuments,
} from '../repos/documents';

export const MAX_UPLOAD_BYTES = 20 * 1024 * 1024;

// Memory storage: file bytes never touch the server's disk, so there are no temp files to
// forget when a user deletes something (R6). They go straight into the database.
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: MAX_UPLOAD_BYTES, files: 1, fields: 5 },
  // Decode filenames as UTF-8 so "Résumé.pdf" is not mangled.
  defParamCharset: 'utf8',
} as multer.Options);

const idParam = z.uuid();

export const documentsRouter = Router();
documentsRouter.use('/documents', requireAuth);

documentsRouter.get('/documents', async (req, res) => {
  res.json({ documents: await listDocuments(uid(req)) });
});

documentsRouter.post('/documents', uploadLimiter, upload.single('file'), async (req, res) => {
  const userId = uid(req);
  const file = req.file;
  if (!file || file.size === 0) throw new HttpError(400, 'Choose a PDF, TXT or MD file to upload.');
  const { documentId, forceNew } = uploadFieldsSchema.parse(req.body ?? {});

  const filename = file.originalname.slice(0, 255);
  const kind = detectFileKind(file.buffer, filename);
  if (!kind) throw new HttpError(415, 'Only PDF, TXT and Markdown files are supported.');

  const sha256 = crypto.createHash('sha256').update(file.buffer).digest('hex');
  const newFile = { filename, mime: kind.mime, sha256, sizeBytes: file.size, bytes: file.buffer };
  const title =
    filename
      .replace(/\.(pdf|txt|md|markdown)$/i, '')
      .trim()
      .slice(0, 200) || 'Untitled';

  let created: { documentId: string; versionId: string } | null;
  if (documentId) {
    // Explicit new version of an existing document (R3).
    const same = await findCurrentVersionBySha(userId, sha256, documentId);
    if (same)
      throw new HttpError(409, 'This exact file is already the current version.', {
        duplicate: true,
      });
    created = await addVersion(userId, documentId, newFile);
    if (!created) throw notFound();
  } else {
    const same = await findCurrentVersionBySha(userId, sha256);
    if (same) {
      throw new HttpError(409, `This exact file is already uploaded as "${same.title}".`, {
        duplicate: true,
      });
    }
    // Same name as an existing document: ask whether this is a new version, rather than guess.
    const result = await createDocumentWithVersion(userId, title, newFile, { forceNew });
    if ('possibleMatch' in result) {
      const match = result.possibleMatch;
      throw new HttpError(409, `You already have a document called "${match.title}".`, {
        possibleMatch: { id: match.id, title: match.title },
      });
    }
    created = result;
  }

  enqueue(userId, created.versionId);
  res.status(202).json({ document: await getDocument(userId, created.documentId) });
});

documentsRouter.get('/documents/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const doc = id.success ? await getDocument(uid(req), id.data) : null;
  if (!doc) throw notFound();
  res.json({ document: doc });
});

documentsRouter.get('/documents/:id/chunks/:chunkId', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const chunkId = idParam.safeParse(req.params.chunkId);
  const chunk =
    id.success && chunkId.success ? await getChunk(uid(req), id.data, chunkId.data) : null;
  if (!chunk) throw notFound();
  res.json({ chunk });
});

documentsRouter.delete('/documents/:id', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  if (!id.success || !(await deleteDocument(uid(req), id.data, REDACTED_MESSAGE))) throw notFound();
  res.status(204).end();
});

documentsRouter.delete('/documents/:id/versions/:versionId', async (req, res) => {
  const id = idParam.safeParse(req.params.id);
  const vid = idParam.safeParse(req.params.versionId);
  if (!id.success || !vid.success) throw notFound();
  const result = await deleteVersion(uid(req), id.data, vid.data, REDACTED_MESSAGE);
  if (result === 'not_found') throw notFound();
  if (result === 'is_active') {
    throw new HttpError(409, 'This is the current version. Delete the whole document instead.');
  }
  res.status(204).end();
});
