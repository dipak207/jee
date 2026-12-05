import { useLayoutEffect, useRef, useState } from 'react';
import { enterFullscreen, examEnvironmentReady, request, writeSession } from './client.js';

export function useExamGuard(session, acceptAttempt) {
  const record = useRef(session);
  const listeners = useRef(null);
  const inFlight = useRef(null);
  const [locked, setLocked] = useState(() => Boolean(session.pauseId) || !examEnvironmentReady());
  const [restoring, setRestoring] = useState(false);
  const [issue, setIssue] = useState('');

  function retain(patch) {
    record.current = { ...record.current, ...patch };
    try {
      writeSession(record.current);
    } catch {
      setIssue('This browser could not save recovery data.');
    }
  }

  useLayoutEffect(() => {
    let mounted = true;

    function report() {
      const { id, token, pauseId } = record.current;
      if (inFlight.current?.id === pauseId) return inFlight.current.promise;

      const promise = request(`/attempts/${id}/violations/${pauseId}`, {
        method: 'PUT', token, keepalive: true
      }).then((attempt) => {
        if (mounted) {
          setIssue('');
          acceptAttempt(attempt);
        }
        return attempt;
      }).catch(() => {
        inFlight.current = null;
        if (mounted) setIssue('Reconnecting to record this violation. Your exam time is still running.');
        return null;
      });
      inFlight.current = { id: pauseId, promise };
      return promise;
    }

    function detect() {
      if (examEnvironmentReady() || record.current.pauseId) return;
      retain({ pauseId: crypto.randomUUID() });
      setLocked(true);
      void report();
    }

    async function restore() {
      setRestoring(true);
      setIssue('');
      try {
        await enterFullscreen();
        if (!examEnvironmentReady()) {
          setIssue('Focus this window and use Return to fullscreen again.');
          return;
        }
        if (record.current.pauseId) {
          const status = await report();
          if (!status || status.status === 'submitted') return;
        }
        if (examEnvironmentReady()) {
          retain({ pauseId: null });
          inFlight.current = null;
          setLocked(false);
        } else {
          setIssue('The exam window lost fullscreen or focus. Return to continue.');
        }
      } catch {
        setIssue('The browser did not enter fullscreen. Select Return to fullscreen again.');
      } finally {
        if (mounted) setRestoring(false);
      }
    }

    const reconnect = () => {
      if (record.current.pauseId) void report();
    };
    listeners.current = { detect, restore };
    document.addEventListener('fullscreenchange', detect);
    document.addEventListener('visibilitychange', detect);
    window.addEventListener('blur', detect);
    window.addEventListener('focus', detect);
    window.addEventListener('online', reconnect);
    if (record.current.pauseId) void report();
    else detect();

    return () => {
      mounted = false;
      document.removeEventListener('fullscreenchange', detect);
      document.removeEventListener('visibilitychange', detect);
      window.removeEventListener('blur', detect);
      window.removeEventListener('focus', detect);
      window.removeEventListener('online', reconnect);
    };
  }, [acceptAttempt]);

  function canInteract() {
    listeners.current?.detect();
    return !record.current.pauseId && examEnvironmentReady();
  }

  return {
    locked, restoring, issue, canInteract,
    restore: () => listeners.current?.restore(),
    retain
  };
}
