import { useEffect, useMemo, useRef } from 'react';
import { useAuth } from '../state/auth';
import { useNuniSession } from '../state/nuniSession';
import { createNativeTronClassClient, type NativeTronClassClient } from '../services/tronClassIntegration';
import {
  isNativeTronClassFirebaseOwner,
  nativeTronClassFirebaseDownload,
  nativeTronClassFirebaseRequest,
  nativeTronClassFirebaseSubmissionDownload,
  tronClassUploadQuery,
} from '../services/tronClassNativeTransport';
import { withTronClassContinuity } from '../services/tronClassContinuity';

export type NativeTronClassAccess = { controller: AbortController; client: NativeTronClassClient };

/**
 * One independently verified BFF owner, with platform-session precedence over
 * Firebase. The workspace, Today, calendar and assistant all resolve the
 * TronClass owner here, so they always read the same connection.
 */
export function useNativeTronClassAccess() {
  const platform = useNuniSession();
  const school = useAuth();
  const latest = useRef({ platform, school });
  latest.current = { platform, school };
  const platformBlocked = platform.loading || !!platform.error || platform.pendingLogout;
  const platformSession = !platformBlocked ? platform.session : null;
  const schoolUid =
    !platformBlocked &&
    !platform.session &&
    !school.loading &&
    !school.tokenExpired &&
    school.user &&
    !school.user.uid.startsWith('demo_')
      ? school.user.uid
      : null;
  const owner = platformSession ? `platform:${platformSession.platformAccountId}` : `firebase:${schoolUid}`;
  const scope = platformSession
    ? `platform:${platformSession.platformAccountId}:${platformSession.context}`
    : schoolUid
      ? `firebase:${schoolUid}`
      : '';
  const access = useMemo<NativeTronClassAccess | null>(() => {
    if (!scope) return null;
    const controller = new AbortController();
    if (platformSession) {
      const { platformAccountId, context } = platformSession;
      const isCurrent = () => {
        const auth = latest.current.platform;
        return (
          !controller.signal.aborted &&
          !auth.loading &&
          !auth.error &&
          !auth.pendingLogout &&
          auth.session?.platformAccountId === platformAccountId &&
          auth.session.context === context &&
          auth.isSessionCurrent(platformAccountId, context)
        );
      };
      return {
        controller,
        client: withTronClassContinuity(createNativeTronClassClient({
          owner: `platform:${platformAccountId}`,
          isCurrent,
          request: (input, signal) => latest.current.platform.bffRequest(
            'tronclass', context, input, undefined, undefined, signal ?? controller.signal,
          ),
          download: (input) => latest.current.platform.tronClassDownload(input, context),
          downloadSubmissionAttachment: typeof platform.tronClassSubmissionDownload === 'function'
            ? (input, signal) => latest.current.platform.tronClassSubmissionDownload(input, context, signal)
            : undefined,
          upload: (target, bytes, contentType) =>
            latest.current.platform.upload(
              'tronclass',
              context,
              bytes,
              contentType,
              tronClassUploadQuery(target),
            ),
        })),
      };
    }
    const uid = schoolUid!;
    const isCurrent = () => {
      const auth = latest.current;
      return (
        !controller.signal.aborted &&
        !auth.platform.loading &&
        !auth.platform.pendingLogout &&
        !auth.platform.error &&
        !auth.platform.session &&
        !auth.school.loading &&
        !auth.school.tokenExpired &&
        auth.school.user?.uid === uid &&
        isNativeTronClassFirebaseOwner(uid)
      );
    };
    return {
      controller,
      client: withTronClassContinuity(createNativeTronClassClient({
        owner: `firebase:${uid}`,
        isCurrent,
        request: (input, signal) =>
          nativeTronClassFirebaseRequest(uid, isCurrent, input, signal ?? controller.signal),
        download: (input) =>
          nativeTronClassFirebaseDownload(uid, isCurrent, input, controller.signal),
        downloadSubmissionAttachment: (input, signal) =>
          nativeTronClassFirebaseSubmissionDownload(uid, isCurrent, input, signal),
        upload: (target, bytes, contentType) =>
          nativeTronClassFirebaseRequest(
            uid,
            isCurrent,
            { scope: target, bytes, contentType },
            controller.signal,
          ),
      })),
    };
    // A fresh object from either auth provider must not replace a live screen's owner.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope]);
  useEffect(() => () => access?.controller.abort(), [access]);
  return { platform, school, platformBlocked, owner, scope, access };
}
