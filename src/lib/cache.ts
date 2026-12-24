// Only retain successful loads. Shared work is independent of any one browser request.
export function memoizeAsync<T>(limit: number, ttl: number) {
  const entries = new Map<string, { until: number; value: Promise<T> }>();
  return (
    key: string,
    load: () => Promise<T>,
    valid: (value: T) => boolean = (value: T) => value != null,
  ) => {
    const cached = entries.get(key);
    if (cached && cached.until > Date.now()) {
      // Refresh insertion order for LRU eviction.
      entries.delete(key);
      entries.set(key, cached);
      return cached.value;
    }
    entries.delete(key);
    if (entries.size >= limit) entries.delete(entries.keys().next().value!);
    const discard = () => {
      if (entries.get(key)?.value === value) entries.delete(key);
    };
    const value = Promise.resolve().then(load);
    entries.set(key, { until: Date.now() + ttl, value });
    value.then((result) => {
      if (!valid(result)) discard();
    }, discard);
    return value;
  };
}

export function memoizeSync<T>(limit: number) {
  const entries = new Map<string, T>();
  return (key: string, compute: () => T): T => {
    if (entries.has(key)) {
      const value = entries.get(key)!;
      entries.delete(key);
      entries.set(key, value);
      return value;
    }
    if (entries.size >= limit) entries.delete(entries.keys().next().value!);
    const value = compute();
    entries.set(key, value);
    return value;
  };
}
