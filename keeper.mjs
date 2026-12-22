// Keeps every airport's parked aircraft in one small file so they outlive a cold Vercel function. A write happens only
// when they have changed, and at most once per `every` ms, also across an instance and the one that replaces it,
// because the time of the last write travels in the file: hourly is at most 744 of the Hobby plan's 2,000 Blob uploads
// a month, however many airports there are. Two instances warm at the same moment can each write hourly; at this
// site's traffic Vercel runs one.
const listed = maps => JSON.stringify(Object.fromEntries(Object.entries(maps).map(([code, parked]) => [code, [...parked]])));

export function keeper({ read, write, every = 3600_000 }) {
  let savedAt = 0, saved = '', restored;
  return {
    // Once per instance; a missing or unreadable file starts it empty. `mapFor(code)` is that airport's parked Map.
    restore: mapFor => (restored ??= read().then(file => {
      savedAt = file.savedAt;
      // The first file held Delhi alone, as a list.
      const kept = Array.isArray(file.parked) ? { del: file.parked } : file.parked;
      for (const [code, entries] of Object.entries(kept)) {
        const parked = mapFor(code);
        if (parked) for (const [hex, p] of entries) if (!parked.has(hex)) parked.set(hex, p);
      }
      saved = JSON.stringify(kept);
    }, () => {})),
    // `maps` is { airport code: parked Map }.
    async save(maps, now) {
      const body = listed(maps);
      if (now - savedAt < every || body === saved) return;
      savedAt = now;
      saved = body;
      await write(`{"savedAt":${now},"parked":${body}}`).catch(e => console.warn('blob', e.message));
    },
  };
}
