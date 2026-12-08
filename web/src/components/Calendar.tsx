import { useState } from "react";

interface Props {
  availableFrom: string;
  availableTo: string;
  booked: { start: string; end: string }[];
}

const pad = (n: number) => String(n).padStart(2, "0");
const iso = (y: number, m: number, d: number) => `${y}-${pad(m + 1)}-${pad(d)}`;
const WEEKDAYS = ["Su", "Mo", "Tu", "We", "Th", "Fr", "Sa"];

/** Month view of rental availability. Booked ranges include their end date. */
export default function Calendar({ availableFrom, availableTo, booked }: Props) {
  const today = new Date();
  const todayIso = iso(today.getFullYear(), today.getMonth(), today.getDate());
  const startIso = availableFrom > todayIso ? availableFrom : todayIso;
  const [first, setFirst] = useState(() => ({ y: Number(startIso.slice(0, 4)), m: Number(startIso.slice(5, 7)) - 1 }));

  const lastY = Number(availableTo.slice(0, 4));
  const lastM = Number(availableTo.slice(5, 7)) - 1;
  const canNext = first.y < lastY || (first.y === lastY && first.m < lastM);
  const firstY = Number(availableFrom.slice(0, 4));
  const firstM = Number(availableFrom.slice(5, 7)) - 1;
  const canPrev = first.y > firstY || (first.y === firstY && first.m > firstM);

  // Never leave the available months, however fast the buttons are pressed.
  const move = (delta: number) =>
    setFirst(({ y, m }) => {
      const d = new Date(y, m + delta, 1);
      const key = d.getFullYear() * 12 + d.getMonth();
      if (key < firstY * 12 + firstM) return { y: firstY, m: firstM };
      if (key > lastY * 12 + lastM) return { y: lastY, m: lastM };
      return { y: d.getFullYear(), m: d.getMonth() };
    });

  const daysInMonth = new Date(first.y, first.m + 1, 0).getDate();
  const offset = new Date(first.y, first.m, 1).getDay();
  const cells: (string | null)[] = [...Array(offset).fill(null)];
  for (let d = 1; d <= daysInMonth; d++) cells.push(iso(first.y, first.m, d));

  const status = (day: string) => {
    if (day < availableFrom || day > availableTo || day < todayIso) return "off";
    if (booked.some((b) => day >= b.start && day <= b.end)) return "booked";
    return "open";
  };

  const title = new Date(first.y, first.m, 1).toLocaleDateString("en-US", { month: "long", year: "numeric" });

  return (
    <div className="calendar">
      <div className="calendar-head">
        <button type="button" onClick={() => move(-1)} disabled={!canPrev} aria-label="Previous month">
          ‹
        </button>
        <span>{title}</span>
        <button type="button" onClick={() => move(1)} disabled={!canNext} aria-label="Next month">
          ›
        </button>
      </div>
      <div className="calendar-grid">
        {WEEKDAYS.map((w) => (
          <div key={w} className="calendar-weekday">
            {w}
          </div>
        ))}
        {cells.map((day, i) =>
          day ? (
            <div key={day} className={`calendar-day ${status(day)}`} title={status(day) === "booked" ? "Booked, or held for shipping and cleaning" : undefined}>
              {Number(day.slice(8))}
            </div>
          ) : (
            <div key={`blank-${i}`} />
          ),
        )}
      </div>
      <div className="calendar-key">
        <span className="key open" /> Available <span className="key booked" /> Booked or held for shipping and cleaning
      </div>
    </div>
  );
}
