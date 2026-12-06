import { afterEach, describe, expect, it, vi } from 'vitest';
import { fsListCollection } from '../../../server/firestoreRest';

describe('firestoreRest fsListCollection :runQuery fallback', () => {
  const originalFetch = globalThis.fetch;

  afterEach(() => {
    globalThis.fetch = originalFetch;
    vi.restoreAllMocks();
  });

  it('falls back to :runQuery on root collections when GET documents.list returns 403', async () => {
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      const urlStr = String(url);
      if (init?.method === 'GET') {
        return new Response(JSON.stringify({ error: { message: 'Missing or insufficient permissions.' } }), {
          status: 403,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      expect(urlStr).toMatch(/\/documents:runQuery$/);
      const body = JSON.parse(String(init?.body || '{}'));
      expect(body.structuredQuery?.from?.[0]?.collectionId).toBe('schools');
      return new Response(
        JSON.stringify([
          {
            document: {
              name: 'projects/p/databases/d/documents/schools/sch_1',
              fields: { name: { stringValue: 'Demo Public School' } },
            },
          },
          { readTime: '2026-12-03T00:00:00Z' },
        ]),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    });
    globalThis.fetch = fetchMock as any;

    const docs = await fsListCollection<any>('token-123', 'schools');
    expect(docs).toHaveLength(1);
    expect(docs[0]).toEqual({ id: 'sch_1', name: 'Demo Public School' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it('falls back to parent document :runQuery on subcollections and preserves error metadata if both fail', async () => {
    const calls: string[] = [];
    const fetchMock = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
      calls.push(`${init?.method}:${String(url)}`);
      return new Response(JSON.stringify({ error: { message: 'Missing or insufficient permissions.' } }), {
        status: 403,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    globalThis.fetch = fetchMock as any;

    await expect(fsListCollection('token-123', 'schools/sch_9/school_modules')).rejects.toMatchObject({
      isFirestoreError: true,
      firestoreStatus: 403,
      message: 'Missing or insufficient permissions. [QUERY schools/sch_9/school_modules]',
    });
    expect(calls[1]).toMatch(/\/documents\/schools\/sch_9:runQuery$/);
  });
});
