export function secondsLabel(seconds) {
  return seconds.toFixed(1) + ' s';
}

export function resourceDelivery(url, since) {
  const entries = globalThis.performance?.getEntriesByName?.(url, 'resource');
  const entry = entries?.findLast(({ startTime }) => startTime >= since);
  if (!entry) return 'no resource timing available';

  const duration = secondsLabel(entry.duration / 1000);
  if (entry.transferSize > 0) {
    const responseTime =
      entry.responseStart > 0
        ? '; ' +
          secondsLabel((entry.responseEnd - entry.responseStart) / 1000) +
          ' response transfer window'
        : '';
    return (
      'network activity observed (' +
      duration +
      ' request time' +
      responseTime +
      ')'
    );
  }
  if (
    entry.deliveryType === 'cache' ||
    (entry.transferSize === 0 && entry.encodedBodySize > 0)
  ) {
    return 'browser cache delivery observed (' + duration + ' request time)';
  }
  // A zero transfer size alone also occurs when cross-origin details are hidden.
  return 'delivery source unknown (' + duration + ' request time)';
}
