import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEMO_SCHOOL_COUNT, seedPlatformDemoData } from '../../../server/seedDemoData';

describe('server/seedDemoData incremental & idempotent behavior', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('seeds 1 school with 120 students (Nursery–12), 15 staff, payroll_items, fee_structures, and repairs partial retries without duplicate creates', async () => {
    const store = new Map<string, Record<string, any>>();
    const duplicateWrites: string[] = [];

    const mockFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.endsWith(':commit')) {
        const body = JSON.parse(String(init?.body || '{}'));
        const writes = Array.isArray(body.writes) ? body.writes : [];
        for (const w of writes) {
          const fullName = String(w.update?.name || '');
          const docPath = fullName.replace(/^projects\/[^/]+\/databases\/[^/]+\/documents\//, '');
          if (w.currentDocument?.exists === false && store.has(docPath)) {
            duplicateWrites.push(docPath);
            return new Response(JSON.stringify({ error: { message: `ALREADY_EXISTS: ${docPath}` } }), { status: 409 });
          }
          const fields = w.update?.fields || {};
          const parsedId = fields.id?.stringValue || docPath.split('/').pop() || '';
          store.set(docPath, { id: parsedId, fields });
        }
        return new Response(JSON.stringify({ writeResults: writes.map(() => ({})) }), { status: 200 });
      }

      // LIST collection
      const pathPart = url.replace(/^https?:\/\/[^?]*\/documents\//, '').split('?')[0] || '';
      const prefix = `${pathPart}/`;
      const documents: Array<{ name: string; fields: Record<string, any> }> = [];
      for (const [k, v] of store.entries()) {
        if (k.startsWith(prefix) && !k.slice(prefix.length).includes('/')) {
          documents.push({
            name: `projects/test/databases/test/documents/${k}`,
            fields: v.fields || { id: { stringValue: v.id } },
          });
        }
      }
      return new Response(JSON.stringify({ documents }), { status: 200 });
    });

    vi.stubGlobal('fetch', mockFetch);

    expect(DEMO_SCHOOL_COUNT).toBe(10);

    const run1 = await seedPlatformDemoData({
      idToken: 'fake-id-token',
      uid: 'owner_uid_1',
      ownerEmail: 'mohnish.imgglobal@gmail.com',
      actorName: 'Platform Owner',
      demoPassword: 'StrongTestPassword@2026',
      hashScrypt: () => ({ salt: 's1', hash: 'h1', algorithm: 'scrypt' }),
      schoolIndexes: [1],
      includeTail: true,
    });

    expect(duplicateWrites).toEqual([]);
    expect(run1.schoolsCreated).toBe(1);
    expect(run1.schoolsSkipped).toBe(0);
    expect(run1.studentsCreated).toBe(120);
    expect(run1.staffCreated).toBe(15);
    expect(run1.paymentsCreated).toBe(1);
    expect(run1.ticketsCreated).toBe(1);
    expect(run1.totalDocumentsWritten).toBeGreaterThan(450);

    const keys = Array.from(store.keys());
    expect(keys.some((k) => k.includes('/mem_par_'))).toBe(false);
    expect(keys.some((k) => k.startsWith('schools/sch_demo_01/payroll_items/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('schools/sch_demo_01/fee_structures/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('schools/sch_demo_01/substitutions/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('schools/sch_demo_01/documents/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('schools/sch_demo_01/vendors/'))).toBe(true);
    expect(keys.some((k) => k.startsWith('schools/sch_demo_01/reconciliations/'))).toBe(true);

    // Re-running on already complete school must skip cleanly with zero writes
    const run2 = await seedPlatformDemoData({
      idToken: 'fake-id-token',
      uid: 'owner_uid_1',
      ownerEmail: 'mohnish.imgglobal@gmail.com',
      actorName: 'Platform Owner',
      demoPassword: 'StrongTestPassword@2026',
      hashScrypt: () => ({ salt: 's1', hash: 'h1', algorithm: 'scrypt' }),
      schoolIndexes: [1],
      includeTail: true,
    });
    expect(run2.schoolsCreated).toBe(0);
    expect(run2.schoolsSkipped).toBe(1);
    expect(run2.totalDocumentsWritten).toBe(0);

    // Simulate interrupted prior run: remove 10 students from school 1 while keeping root, sub_history, and notifications
    for (let i = 111; i <= 120; i++) {
      store.delete(`schools/sch_demo_01/students/stu_demo_01_${String(i).padStart(3, '0')}`);
    }

    const run3 = await seedPlatformDemoData({
      idToken: 'fake-id-token',
      uid: 'owner_uid_1',
      ownerEmail: 'mohnish.imgglobal@gmail.com',
      actorName: 'Platform Owner',
      demoPassword: 'StrongTestPassword@2026',
      hashScrypt: () => ({ salt: 's1', hash: 'h1', algorithm: 'scrypt' }),
      schoolIndexes: [1],
      includeTail: true,
    });
    expect(duplicateWrites).toEqual([]);
    expect(run3.schoolsSkipped).toBe(0);
    expect(run3.studentsCreated).toBe(10);
    expect(run3.totalDocumentsWritten).toBeGreaterThanOrEqual(10);
  });
});
