import { eventTime } from "@/lib/localTime";

export function MoonEvents({
  zone,
  rise,
  set,
}: {
  zone: string;
  rise: string | null;
  set: string | null;
}) {
  const time = (iso: string | null) => iso ? eventTime(zone, iso) : "无";
  return (
    <span className="inline-flex flex-wrap gap-x-4 gap-y-1">
      <span className="whitespace-nowrap">
        月出 <b>{time(rise)}</b>
      </span>
      <span className="whitespace-nowrap">
        月落 <b>{time(set)}</b>
      </span>
    </span>
  );
}
