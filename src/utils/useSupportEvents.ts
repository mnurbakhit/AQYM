import { useEffect, useState } from 'react';

export function useSupportEvents(authToken: string | null) {
  const [live, setLive] = useState(false);
  const [revision, setRevision] = useState(0);
  const refresh = () => setRevision((value) => value + 1);

  useEffect(() => {
    setLive(false);
    if (!authToken) return;
    const controller = new AbortController();
    let reconnect: number | undefined;
    const connect = async () => {
      let reconnectEnabled = true;
      try {
        const response = await fetch('/api/support/events', {
          headers: { Authorization: `Bearer ${authToken}`, Accept: 'text/event-stream' },
          signal: controller.signal,
        });
        if (response.status === 401 || response.status === 403) { reconnectEnabled = false; return; }
        if (!response.ok || !response.body) throw new Error('Support stream unavailable');
        if (controller.signal.aborted) return;
        setLive(true);
        const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
        let buffer = '';
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read();
          if (done) break;
          buffer += value;
          const events = buffer.split('\n\n');
          buffer = events.pop() ?? '';
          if (events.some((event) => event.startsWith('data:'))) refresh();
        }
      } catch {
        // Reconnect after an interrupted stream.
      } finally {
        if (!controller.signal.aborted) {
          setLive(false);
          if (reconnectEnabled) reconnect = window.setTimeout(connect, 3000);
        }
      }
    };
    void connect();
    const refreshTimer = window.setInterval(refresh, 15000);
    return () => {
      controller.abort();
      window.clearTimeout(reconnect);
      window.clearInterval(refreshTimer);
    };
  }, [authToken]);

  return { live, revision, refresh };
}
