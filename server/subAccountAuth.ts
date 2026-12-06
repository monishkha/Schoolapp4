import crypto from 'crypto';
import express, { Request, RequestHandler, Response } from 'express';
import { DecodedIdToken } from 'firebase-admin/auth';
import { z } from 'zod';
import { getSchoolSubscriptionState } from '../src/lib/platformAnalytics.ts';
import { PortalKind, PortalSession, SchoolEntityDoc, SchoolMember, SchoolRecord } from '../src/lib/types.ts';
import {
  CommitWriteOp,
  fsCommit,
  fsGetDoc,
  fsListCollection,
  fsQueryCollectionByArrayContains,
} from './firestoreRest.ts';

interface AuthenticatedRequest extends Request {
  firebaseUser?: DecodedIdToken;
}

export interface SubAccountAuthDeps {
  requireFirebaseAuth: RequestHandler;
  isPlatformOwnerToken: (decoded?: DecodedIdToken) => boolean;
  hashScrypt: (password: string, existingSalt?: string) => { salt: string; hash: string; algorithm: 'scrypt' };
  verifyPasswordHash: (
    password: string,
    salt: string,
    expectedHash: string,
    algorithm?: string,
  ) => { valid: boolean; needsUpgrade: boolean };
  signSessionToken: (payload: Record<string, any>) => string;
  activeSessions: Map<string, any>;
  loginHistory: Array<any>;
  createRateLimiter: (maxRequests: number, windowMs: number, scope: string) => RequestHandler;
  recordServerError: (reqPath: string, message: string) => void;
}

function normalizeEmail(email: string): string {
  return String(email || '').trim().toLowerCase();
}

function getBearerToken(req: Request): string {
  const authHeader = req.headers.authorization || '';
  return authHeader.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
}

function isPortalRoleCompatible(portalKind: PortalKind, member: SchoolMember): { ok: boolean; error?: string } {
  const roleKey = String(member.roleKey || '').toLowerCase();
  const perms = Array.isArray(member.permissions) ? member.permissions : [];
  if (roleKey === 'parent') {
    return { ok: false, error: 'Parent portal access has been removed.' };
  }
  if (portalKind === 'school') {
    if (roleKey !== 'school_admin' && roleKey !== 'principal' && !perms.includes('*')) {
      return { ok: false, error: 'This account does not have School Admin portal access. Sign in via Staff Portal.' };
    }
    return { ok: true };
  }
  return { ok: true };
}

export function createSubAccountAuthRouter(deps: SubAccountAuthDeps): express.Router {
  const router = express.Router();

  router.post(
    '/sub-account-login',
    deps.createRateLimiter(20, 60_000, 'sub-login'),
    deps.requireFirebaseAuth,
    async (req: AuthenticatedRequest, res: Response) => {
      try {
        const schema = z.object({
          email: z.string().trim().email('Please enter a valid account email address.').max(254),
          password: z.string().min(1, 'Password is required.').max(128),
          portalKind: z.enum(['school', 'staff']),
          schoolId: z.string().trim().regex(/^[a-zA-Z0-9_-]{2,128}$/).optional(),
        });
        const parsed = schema.safeParse(req.body || {});
        if (!parsed.success) {
          return res.status(400).json({ error: parsed.error.issues[0]?.message || 'Invalid login credentials.' });
        }

        const { password, portalKind } = parsed.data;
        const targetEmail = normalizeEmail(parsed.data.email);
        const idToken = getBearerToken(req);
        const user = req.firebaseUser!;
        const callerEmail = normalizeEmail(user.email || '');
        const isOwner = deps.isPlatformOwnerToken(user);
        const ip = req.ip || req.socket.remoteAddress || 'unknown';

        let candidateSchools: SchoolRecord[] = [];
        if (parsed.data.schoolId) {
          const single = await fsGetDoc<SchoolRecord>(idToken, `schools/${parsed.data.schoolId}`);
          if (single) candidateSchools = [single];
        } else if (isOwner) {
          candidateSchools = await fsListCollection<SchoolRecord>(idToken, 'schools');
        } else {
          candidateSchools = await fsQueryCollectionByArrayContains<SchoolRecord>(
            idToken,
            'schools',
            'accessEmails',
            callerEmail,
          );
        }

        if (!candidateSchools.length) {
          return res.status(401).json({ error: 'No authorized school account found for this login.' });
        }

        // Prioritize schools where targetEmail appears in primaryAdminEmail, school email, or accessEmails
        const prioritySchools: SchoolRecord[] = [];
        const secondarySchools: SchoolRecord[] = [];
        for (const s of candidateSchools) {
          const pEmail = normalizeEmail(s.primaryAdminEmail || '');
          const sEmail = normalizeEmail(s.email || '');
          const accessList = Array.isArray(s.accessEmails) ? s.accessEmails.map((e) => normalizeEmail(e)) : [];
          if (pEmail === targetEmail || sEmail === targetEmail || accessList.includes(targetEmail)) {
            prioritySchools.push(s);
          } else {
            secondarySchools.push(s);
          }
        }
        const orderedSchools = [...prioritySchools, ...secondarySchools];

        let matchedSchool: SchoolRecord | null = null;
        let matchedCred: SchoolEntityDoc<any> | null = null;
        let matchedVerify: { valid: boolean; needsUpgrade: boolean; upgradedCredential: any | null } | null = null;
        let wrongPasswordHit = false;
        let inactiveHit = false;

        const BATCH_SIZE = 5;
        for (let i = 0; i < orderedSchools.length && !matchedSchool; i += BATCH_SIZE) {
          const batch = orderedSchools.slice(i, i + BATCH_SIZE);
          const credResults = await Promise.all(
            batch.map(async (school) => {
              try {
                const list = isOwner
                  ? await fsListCollection<SchoolEntityDoc<any>>(idToken, `schools/${school.id}/credentials`)
                  : await fsQueryCollectionByArrayContains<SchoolEntityDoc<any>>(
                      idToken,
                      `schools/${school.id}/credentials`,
                      'accessEmails',
                      callerEmail,
                    );
                return { school, creds: list };
              } catch {
                return { school, creds: [] as SchoolEntityDoc<any>[] };
              }
            }),
          );

          for (const { school, creds } of credResults) {
            const cred = creds.find((c) => normalizeEmail(c.payload?.email || c.userEmail || '') === targetEmail);
            if (!cred) continue;
            if (!cred.payload?.active) {
              inactiveHit = true;
              continue;
            }
            const verified = deps.verifyPasswordHash(
              password,
              String(cred.payload.salt || ''),
              String(cred.payload.hash || ''),
              cred.payload.algorithm,
            );
            if (!verified.valid) {
              wrongPasswordHit = true;
              continue;
            }
            matchedSchool = school;
            matchedCred = cred;
            matchedVerify = {
              valid: true,
              needsUpgrade: verified.needsUpgrade,
              upgradedCredential: verified.needsUpgrade ? deps.hashScrypt(password) : null,
            };
            break;
          }
        }

        if (!matchedSchool || !matchedCred || !matchedVerify) {
          deps.loginHistory.unshift({
            id: crypto.randomBytes(6).toString('hex'),
            email: targetEmail,
            schoolId: matchedSchool?.id || '',
            portalKind,
            status: 'BLOCKED',
            timestamp: new Date().toISOString(),
            ip,
          });
          if (deps.loginHistory.length > 100) deps.loginHistory.length = 100;

          if (wrongPasswordHit) {
            return res.status(401).json({
              error: 'Incorrect password. Please try again or ask your administrator to reset credentials.',
            });
          }
          if (inactiveHit) {
            return res.status(401).json({ error: 'This account has been deactivated.' });
          }
          return res.status(401).json({ error: 'Invalid email or password.' });
        }

        if (matchedSchool.status !== 'ACTIVE') {
          return res.status(401).json({
            error: `This school account is currently ${String(matchedSchool.status || 'inactive').toLowerCase()}. Contact Super Admin.`,
          });
        }

        const subState = getSchoolSubscriptionState(matchedSchool);
        if (!isOwner && portalKind !== 'school' && (subState.isExpired || subState.isSuspended)) {
          return res.status(401).json({
            error: `Subscription or trial period for ${matchedSchool.name} has expired. Ask your School Admin to renew.`,
          });
        }

        const memberId = String(matchedCred.payload?.memberId || '');
        const memberDoc = memberId
          ? await fsGetDoc<SchoolEntityDoc<SchoolMember>>(idToken, `schools/${matchedSchool.id}/members/${memberId}`)
          : null;
        const member = memberDoc?.payload;
        if (!memberDoc || !member) {
          return res.status(401).json({ error: 'Member profile missing.' });
        }
        if (!member.active) {
          return res.status(401).json({ error: 'This account has been deactivated by your School Admin.' });
        }

        const compat = isPortalRoleCompatible(portalKind, member);
        if (!compat.ok) {
          return res.status(400).json({ error: compat.error });
        }

        const nowIso = new Date().toISOString();
        const upgradeOps: CommitWriteOp[] = [];
        if (matchedVerify.needsUpgrade && matchedVerify.upgradedCredential) {
          upgradeOps.push({
            docPath: `schools/${matchedSchool.id}/credentials/${matchedCred.id}`,
            mode: 'update',
            serverTimestampFields: ['updatedAt'],
            data: {
              payload: {
                ...(matchedCred.payload || {}),
                salt: matchedVerify.upgradedCredential.salt,
                hash: matchedVerify.upgradedCredential.hash,
                algorithm: matchedVerify.upgradedCredential.algorithm,
              },
            },
          });
        }
        upgradeOps.push({
          docPath: `schools/${matchedSchool.id}/members/${memberDoc.id}`,
          mode: 'update',
          serverTimestampFields: ['updatedAt'],
          data: {
            payload: {
              ...member,
              lastLoginAt: nowIso,
            },
          },
        });
        await fsCommit(idToken, upgradeOps).catch(() => undefined);

        const sessionId = `ses_${crypto.randomBytes(10).toString('hex')}`;
        const issuedAt = new Date();
        const expiresAt = new Date(issuedAt.getTime() + 8 * 60 * 60 * 1000);
        activeSessionsRecord();

        function activeSessionsRecord() {
          deps.activeSessions.set(sessionId, {
            sessionId,
            uid: user.uid,
            email: targetEmail,
            schoolId: matchedSchool!.id,
            roleKey: member!.roleKey,
            portalKind,
            issuedAt: issuedAt.toISOString(),
            expiresAt: expiresAt.toISOString(),
            revoked: false,
            userAgent: String(req.headers['user-agent'] || '').slice(0, 140),
            ip,
          });
          deps.loginHistory.unshift({
            id: crypto.randomBytes(6).toString('hex'),
            email: targetEmail,
            schoolId: matchedSchool!.id,
            portalKind,
            status: 'SUCCESS',
            timestamp: issuedAt.toISOString(),
            ip,
          });
          if (deps.loginHistory.length > 100) deps.loginHistory.length = 100;
        }

        const accessToken = deps.signSessionToken({
          sid: sessionId,
          email: targetEmail,
          schoolId: matchedSchool.id,
          roleKey: member.roleKey,
          exp: expiresAt.getTime(),
        });

        const deptIds =
          Array.isArray(member.departmentIds) && member.departmentIds.length
            ? member.departmentIds
            : member.departmentId
              ? [member.departmentId]
              : [];
        const deptNames =
          Array.isArray(member.departmentNames) && member.departmentNames.length
            ? member.departmentNames
            : member.departmentName
              ? [member.departmentName]
              : [];

        const session: PortalSession = {
          portal: portalKind,
          authUid: user.uid,
          authEmail: callerEmail,
          memberEmail: targetEmail,
          memberId: memberDoc.id,
          name: member.name,
          roleKey: member.roleKey,
          roleName: member.roleName || member.roleKey.replace(/_/g, ' '),
          schoolId: matchedSchool.id,
          schoolName: matchedSchool.name,
          schoolCode: matchedSchool.code,
          departmentId: deptIds[0] || member.departmentId || null,
          departmentName: deptNames[0] || member.departmentName || null,
          departmentIds: deptIds,
          departmentNames: deptNames,
          assignedClassIds: Array.isArray(member.assignedClassIds) ? member.assignedClassIds : [],
          assignedClassNames: Array.isArray(member.assignedClassNames) ? member.assignedClassNames : [],
          canCreateSubordinates: Boolean(member.canCreateSubordinates),
          permissions: member.permissions || [],
          permissionMatrix: member.permissionMatrix || {},
          linkedStudentIds: member.linkedStudentIds || [],
          isPlatformOwner: isOwner,
          isImpersonatedSubAccount: targetEmail !== callerEmail,
          mustChangePassword: Boolean(matchedCred.payload?.mustChangePassword || member.mustChangePassword),
          sessionId,
          accessToken,
        };

        return res.json({
          session,
          school: matchedSchool,
        });
      } catch (err: any) {
        deps.recordServerError(req.path, err?.message || 'Sub-account login failed');
        const status =
          err?.isFirestoreError && [403, 502, 503, 504].includes(Number(err?.statusCode))
            ? 500
            : Number(err?.statusCode) || 500;
        return res.status(status >= 400 && status < 600 ? status : 500).json({
          error: err?.message || 'Unable to verify login credentials.',
        });
      }
    },
  );

  return router;
}
