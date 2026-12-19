// Leaflet owns each marker's transform. Offset only the text so coordinates,
// ray endpoints and clickable areas stay anchored when labels get crowded.
export function layoutMapLabels(map: HTMLElement) {
  const labels = [
    ...map.querySelectorAll<HTMLElement>(".map-bearing"),
    ...map.querySelectorAll<HTMLElement>(".map-ridge"),
  ];
  if (!labels.length) return;
  const bounds = map.getBoundingClientRect();
  const occupied = Array.from(
    map.querySelectorAll(".map-selected, .map-pin, .map-detail > div > div, .leaflet-control-zoom"),
    (el) => el.getBoundingClientRect(),
  ).filter((rect) => rect.width && rect.height);
  const hint = map.parentElement?.querySelector(".map-hint");
  if (hint) occupied.push(hint.getBoundingClientRect());
  const gap = 5;
  const placements = labels.map((label) => {
    const anchor = label.parentElement!.getBoundingClientRect();
    const { width, height } = label.getBoundingClientRect();
    const x = anchor.left,
      y = anchor.top;
    if (x < bounds.left || x > bounds.right || y < bounds.top || y > bounds.bottom)
      return { label, dx: 0, dy: 0 };
    const left = Math.max(bounds.left + gap, Math.min(x - width / 2, bounds.right - width - gap));
    const overlaps = occupied.filter((r) => r.right + gap > left && r.left < left + width + gap);
    const preferred = Math.max(bounds.top + gap, Math.min(y - height / 2, bounds.bottom - height - gap));
    const candidates = [preferred, ...overlaps.flatMap((r) => [r.top - height - gap, r.bottom + gap])];
    const top =
      candidates
        .sort((a, b) => Math.abs(a - preferred) - Math.abs(b - preferred))
        .find(
          (t) =>
            t >= bounds.top + gap &&
            t + height <= bounds.bottom - gap &&
            overlaps.every((r) => t + height + gap <= r.top || t >= r.bottom + gap),
        ) ?? preferred;
    occupied.push(new DOMRect(left, top, width, height));
    return { label, dx: left + width / 2 - x, dy: top + height / 2 - y };
  });
  for (const { label, dx, dy } of placements) {
    label.style.translate = `${dx}px ${dy}px`;
    const leader = label.previousElementSibling as HTMLElement;
    leader.style.width = Math.hypot(dx, dy) + "px";
    leader.style.transform = `rotate(${Math.atan2(dy, dx)}rad)`;
  }
}
