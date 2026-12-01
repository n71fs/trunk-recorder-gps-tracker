export function collectionSummary(connected, source) {
  if (!connected) return 'Dashboard disconnected · reconnecting automatically. Saved browser positions remain available.';
  if (!source?.connected && source?.connectionIssue === 'authentication') return 'Recorder sign-in required or token rejected · set a valid View/listen Recorder access token in the plugin settings. Retrying automatically.';
  if (!source?.connected && source?.connectionIssue === 'refused') return 'Recorder refused the connection · check Recorder URL, the allowed hostname/origin in TR Pro Access settings, and proxy rules. Retrying automatically.';
  if (!source?.connected) return 'Recorder disconnected · collection interrupted; retrying automatically. Saved history remains available.';
  if (source.phase !== 'running') return 'Recorder connected · idle. Waiting for TR Pro to start decoding.';
  if (!source.lastLiveMs) return 'Recorder connected · waiting for the first live GPS fix. No live GPS has arrived since collection started.';
  return 'Recorder connected · listening for decoded GPS. The latest location may be stale if a radio has not reported again.';
}
