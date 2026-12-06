import firebaseConfig from '../firebase-applet-config.json' with { type: 'json' };

export const FIRESTORE_PROJECT_ID = firebaseConfig.projectId;
export const FIRESTORE_DATABASE_ID = firebaseConfig.firestoreDatabaseId || '(default)';
export const FIRESTORE_BASE_URL = `https://firestore.googleapis.com/v1/projects/${FIRESTORE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents`;
export const FIRESTORE_COMMIT_URL = `${FIRESTORE_BASE_URL}:commit`;

export function fullFirestoreDocName(docPath: string): string {
  const cleanPath = docPath.replace(/^\/+/, '');
  return `projects/${FIRESTORE_PROJECT_ID}/databases/${FIRESTORE_DATABASE_ID}/documents/${cleanPath}`;
}

export function extractDocIdFromName(name?: string): string {
  if (!name) return '';
  const parts = name.split('/');
  return parts[parts.length - 1] || '';
}

export type FirestoreValue =
  | { nullValue: null }
  | { booleanValue: boolean }
  | { integerValue: string }
  | { doubleValue: number }
  | { timestampValue: string }
  | { stringValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

export interface FirestoreRestDocument {
  name?: string;
  fields?: Record<string, FirestoreValue>;
  createTime?: string;
  updateTime?: string;
}

export function toFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((item) => item !== undefined).map((item) => toFirestoreValue(item)),
      },
    };
  }
  if (typeof val === 'object') {
    return {
      mapValue: {
        fields: toFirestoreFields(val as Record<string, unknown>),
      },
    };
  }
  return { stringValue: String(val) };
}

export function toFirestoreFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [key, value] of Object.entries(obj || {})) {
    if (value === undefined) continue;
    fields[key] = toFirestoreValue(value);
  }
  return fields;
}

export function fromFirestoreValue(val?: FirestoreValue): any {
  if (!val || typeof val !== 'object') return undefined;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('stringValue' in val) return val.stringValue;
  if ('arrayValue' in val) {
    const arr = val.arrayValue?.values || [];
    return arr.map((item) => fromFirestoreValue(item));
  }
  if ('mapValue' in val) {
    return fromFirestoreFields(val.mapValue?.fields || {});
  }
  return undefined;
}

export function fromFirestoreFields(fields?: Record<string, FirestoreValue>): Record<string, any> {
  const out: Record<string, any> = {};
  if (!fields) return out;
  for (const [key, value] of Object.entries(fields)) {
    out[key] = fromFirestoreValue(value);
  }
  return out;
}

export function fromFirestoreDoc<T = Record<string, any>>(doc: FirestoreRestDocument): T {
  const data = fromFirestoreFields(doc.fields);
  if (!data.id && doc.name) {
    data.id = extractDocIdFromName(doc.name);
  }
  return data as T;
}

async function parseFirestoreError(res: Response, context: string): Promise<Error> {
  let msg = `Firestore REST error (${res.status}) during ${context}`;
  try {
    const body: any = await res.json();
    const detail = body?.error?.message || body?.[0]?.error?.message;
    if (detail) msg = `${detail} [${context}]`;
  } catch {
    // ignore parse failure
  }
  const err: any = new Error(msg);
  err.statusCode = res.status;
  err.isFirestoreError = true;
  err.firestoreStatus = res.status;
  return err;
}

export async function fsGetDoc<T = Record<string, any>>(idToken: string, docPath: string): Promise<T | null> {
  const cleanPath = docPath.replace(/^\/+/, '');
  const res = await fetch(`${FIRESTORE_BASE_URL}/${cleanPath}`, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
    },
  });
  if (res.status === 404) return null;
  if (!res.ok) {
    throw await parseFirestoreError(res, `GET ${cleanPath}`);
  }
  const json = (await res.json()) as FirestoreRestDocument;
  return fromFirestoreDoc<T>(json);
}

async function fsRunCollectionQuery<T = Record<string, any>>(
  idToken: string,
  cleanCollectionPath: string,
  where?: Record<string, any>,
): Promise<T[]> {
  const segments = cleanCollectionPath.split('/').filter(Boolean);
  if (segments.length === 0) return [];
  const collectionId = segments[segments.length - 1];
  const parentDocSegments = segments.slice(0, -1);
  const runQueryUrl =
    parentDocSegments.length > 0
      ? `${FIRESTORE_BASE_URL}/${parentDocSegments.join('/')}:runQuery`
      : `${FIRESTORE_BASE_URL}:runQuery`;

  const structuredQuery: Record<string, any> = {
    from: [{ collectionId }],
  };
  if (where) {
    structuredQuery.where = where;
  }

  const res = await fetch(runQueryUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${idToken}`,
    },
    body: JSON.stringify({ structuredQuery }),
  });
  if (res.status === 404) {
    return [];
  }
  if (!res.ok) {
    throw await parseFirestoreError(res, `QUERY ${cleanCollectionPath}`);
  }
  const rows: any = await res.json();
  if (!Array.isArray(rows)) return [];
  const out: T[] = [];
  for (const row of rows) {
    if (row?.document) {
      out.push(fromFirestoreDoc<T>(row.document as FirestoreRestDocument));
    }
  }
  return out;
}

export async function fsQueryCollectionByArrayContains<T = Record<string, any>>(
  idToken: string,
  collectionPath: string,
  fieldPath: string,
  value: string,
): Promise<T[]> {
  const cleanPath = collectionPath.replace(/^\/+|\/+$/g, '');
  return fsRunCollectionQuery<T>(idToken, cleanPath, {
    fieldFilter: {
      field: { fieldPath },
      op: 'ARRAY_CONTAINS',
      value: { stringValue: value },
    },
  });
}

export async function fsListCollection<T = Record<string, any>>(
  idToken: string,
  collectionPath: string,
  pageSize = 300,
): Promise<T[]> {
  const cleanPath = collectionPath.replace(/^\/+|\/+$/g, '');
  const all: T[] = [];
  let pageToken = '';

  do {
    const qs = new URLSearchParams({ pageSize: String(pageSize) });
    if (pageToken) qs.set('pageToken', pageToken);
    const res = await fetch(`${FIRESTORE_BASE_URL}/${cleanPath}?${qs.toString()}`, {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${idToken}`,
      },
    });
    if (res.status === 404) {
      return [];
    }
    if ((res.status === 403 || res.status === 400) && !pageToken) {
      return await fsRunCollectionQuery<T>(idToken, cleanPath);
    }
    if (!res.ok) {
      throw await parseFirestoreError(res, `LIST ${cleanPath}`);
    }
    const json: any = await res.json();
    const docs: FirestoreRestDocument[] = Array.isArray(json?.documents) ? json.documents : [];
    for (const d of docs) {
      all.push(fromFirestoreDoc<T>(d));
    }
    pageToken = typeof json?.nextPageToken === 'string' ? json.nextPageToken : '';
  } while (pageToken);

  return all;
}

export interface CommitWriteOp {
  docPath: string;
  data?: Record<string, unknown>;
  /**
   * 'create' enforces exists=false and sets request-time transforms.
   * 'upsert' writes all provided fields without an existence precondition.
   * 'update' sets updateMask to Object.keys(data) + enforces exists=true.
   * 'delete' removes the document atomically inside the commit batch.
   */
  mode: 'create' | 'upsert' | 'update' | 'delete';
  serverTimestampFields?: string[];
}

export function buildCommitWrite(op: CommitWriteOp): Record<string, any> {
  if (op.mode === 'delete') {
    return {
      delete: fullFirestoreDocName(op.docPath),
    };
  }

  const cleanData: Record<string, unknown> = {};
  const tsSet = new Set(op.serverTimestampFields || []);
  for (const [k, v] of Object.entries(op.data || {})) {
    if (v === undefined || tsSet.has(k)) continue;
    cleanData[k] = v;
  }

  const write: Record<string, any> = {
    update: {
      name: fullFirestoreDocName(op.docPath),
      fields: toFirestoreFields(cleanData),
    },
  };

  if (op.mode === 'update') {
    write.updateMask = {
      fieldPaths: Object.keys(cleanData),
    };
    write.currentDocument = { exists: true };
  } else if (op.mode === 'create') {
    write.currentDocument = { exists: false };
  }

  if (tsSet.size > 0) {
    write.updateTransforms = Array.from(tsSet).map((fieldPath) => ({
      fieldPath,
      setToServerValue: 'REQUEST_TIME',
    }));
  }

  return write;
}

export async function fsCommit(idToken: string, ops: CommitWriteOp[]): Promise<void> {
  if (!ops.length) return;
  const CHUNK_SIZE = 20;
  for (let i = 0; i < ops.length; i += CHUNK_SIZE) {
    const chunk = ops.slice(i, i + CHUNK_SIZE).map((op) => buildCommitWrite(op));
    const res = await fetch(FIRESTORE_COMMIT_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${idToken}`,
      },
      body: JSON.stringify({ writes: chunk }),
    });
    if (!res.ok) {
      throw await parseFirestoreError(res, `COMMIT (${chunk.length} writes)`);
    }
  }
}
