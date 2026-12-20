import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { brlCompact } from "@core/money.ts";
import { cx } from "@web/ui/kit.tsx";

export interface Line {
  id: string;
  values: (number | null)[];
  color: string;
  width?: number;
  dash?: boolean;
  area?: boolean;
  end?: boolean;
}

export interface FanBand {
  low: number[];
  high: number[];
  opacity: number;
}

interface Props {
  /** Horizontal position of each point, in any unit. Defaults to even spacing. */
  xs?: number[];
  count: number;
  lines: Line[];
  bands?: FanBand[];
  xTicks: { at: number; label: string }[];
  reference?: { value: number; label: string };
  marks?: { at: number; label: string }[];
  tooltip: (index: number) => ReactNode;
  height?: number;
  label: string;
  zero?: boolean;
  className?: string;
}

/** Measures before the browser paints, so charts never jump into place. */
export function useWidth() {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    setWidth(node.clientWidth);
    const observer = new ResizeObserver(() => setWidth(node.clientWidth));
    observer.observe(node);
    return () => observer.disconnect();
  }, []);
  return [ref, width] as const;
}

/** Round tick values that cover the range with about four steps. */
export function niceScale(low: number, high: number, steps = 4) {
  if (high <= low) return { min: low, max: low + 1, ticks: [low] };
  const rough = (high - low) / steps;
  const power = 10 ** Math.floor(Math.log10(rough));
  const unit = [1, 2, 2.5, 5, 10].find((value) => value * power >= rough) ?? 10;
  const step = unit * power;
  const min = Math.floor(low / step) * step;
  const max = Math.ceil(high / step) * step;
  const ticks: number[] = [];
  for (let value = min; value <= max + step / 2; value += step) ticks.push(Math.round(value));
  return { min, max, ticks };
}

export function TimeChart({
  xs,
  count,
  lines,
  bands = [],
  xTicks,
  reference,
  marks = [],
  tooltip,
  height = 220,
  label,
  zero = true,
  className,
}: Props) {
  const [ref, width] = useWidth();
  const [active, setActive] = useState<number | null>(null);
  const gradient = useId();

  const left = 58;
  const right = 14;
  const top = marks.length ? 26 : 12;
  const bottom = 26;
  const inner = Math.max(1, width - left - right);
  const plot = height - top - bottom;

  let low = zero ? 0 : Number.POSITIVE_INFINITY;
  let high = Number.NEGATIVE_INFINITY;
  const see = (value: number | null) => {
    if (value === null) return;
    low = Math.min(low, value);
    high = Math.max(high, value);
  };
  for (const line of lines) for (const value of line.values) see(value);
  for (const band of bands) {
    for (const value of band.low) see(value);
    for (const value of band.high) see(value);
  }
  if (reference) see(reference.value);
  if (!Number.isFinite(high)) high = 1;
  const scale = niceScale(low, high);

  const positions = xs ?? Array.from({ length: count }, (_, index) => index);
  const first = positions[0] ?? 0;
  const span = Math.max(1e-9, (positions.at(-1) ?? 1) - first);
  const px = (value: number) => left + ((value - first) / span) * inner;
  const x = (index: number) => px(positions[index] ?? first);
  const y = (value: number) => top + (1 - (value - scale.min) / (scale.max - scale.min)) * plot;

  const path = (values: (number | null)[]) => {
    let text = "";
    let pen = false;
    for (const [index, value] of values.entries()) {
      if (value === null) {
        pen = false;
        continue;
      }
      text += `${pen ? "L" : "M"}${x(index).toFixed(1)} ${y(value).toFixed(1)}`;
      pen = true;
    }
    return text;
  };
  const ribbon = (band: FanBand) =>
    `${path(band.high)}${band.low
      .map((value, index) => `L${x(index).toFixed(1)} ${y(value).toFixed(1)}`)
      .reverse()
      .join("")}Z`;

  const locate = (clientX: number, box: DOMRect) => {
    const target = clientX - box.left;
    let best = 0;
    for (let index = 1; index < count; index += 1) {
      if (Math.abs(x(index) - target) < Math.abs(x(best) - target)) best = index;
    }
    setActive(best);
  };

  const tipX = active === null ? 0 : x(active);
  const flip = tipX > width / 2;

  return (
    // The chart is a widget you can explore with a pointer or the arrow keys.
    // oxlint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
    <div
      ref={ref}
      className={cx("relative touch-pan-y select-none", className)}
      style={{ height }}
      role="application"
      aria-label={`${label}. Use as setas para ler os valores.`}
      // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
      tabIndex={0}
      onPointerMove={(event) => locate(event.clientX, event.currentTarget.getBoundingClientRect())}
      onPointerDown={(event) => locate(event.clientX, event.currentTarget.getBoundingClientRect())}
      onPointerLeave={() => setActive(null)}
      onBlur={() => setActive(null)}
      onKeyDown={(event) => {
        const move = event.key === "ArrowRight" ? 1 : event.key === "ArrowLeft" ? -1 : 0;
        if (!move) return;
        event.preventDefault();
        setActive((index) =>
          Math.min(count - 1, Math.max(0, (index ?? (move > 0 ? -1 : count)) + move)),
        );
      }}
    >
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          <defs>
            <linearGradient id={gradient} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stopColor="var(--jade)" stopOpacity="0.2" />
              <stop offset="1" stopColor="var(--jade)" stopOpacity="0" />
            </linearGradient>
          </defs>
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
              <text
                x={left - 10}
                y={y(tick) + 4}
                textAnchor="end"
                className="axis tab fill-faint text-[11px]"
              >
                {brlCompact(tick).replace("R$ ", "")}
              </text>
            </g>
          ))}
          {xTicks.map((tick) => (
            <text
              key={`${tick.at}-${tick.label}`}
              x={Math.min(width - right - 8, Math.max(left + 8, px(tick.at)))}
              y={height - 6}
              textAnchor="middle"
              className="fill-faint text-[11px]"
            >
              {tick.label}
            </text>
          ))}
          {bands.map((band) => (
            <path key={band.opacity} d={ribbon(band)} fill="var(--jade)" opacity={band.opacity} />
          ))}
          {marks.map((mark) => (
            <g key={mark.label}>
              <line
                x1={px(mark.at)}
                x2={px(mark.at)}
                y1={top - 4}
                y2={top + plot}
                stroke="var(--line-strong)"
              />
              <text
                x={px(mark.at)}
                y={top - 10}
                textAnchor={
                  px(mark.at) > width * 0.82 ? "end" : px(mark.at) < left + 40 ? "start" : "middle"
                }
                className="fill-soft text-[11px]"
              >
                {mark.label}
              </text>
            </g>
          ))}
          {reference && (
            <g>
              <line
                x1={left}
                x2={width - right}
                y1={y(reference.value)}
                y2={y(reference.value)}
                stroke="var(--soft)"
                strokeWidth={1.5}
                strokeDasharray="6 4"
              />
              <text x={left + 6} y={y(reference.value) - 7} className="money fill-soft text-[11px]">
                {reference.label}
              </text>
            </g>
          )}
          {lines.map((line) => {
            const d = path(line.values);
            const known = line.values.findLastIndex((value) => value !== null);
            const start = line.values.findIndex((value) => value !== null);
            const last = line.values[known];
            return (
              <g key={line.id}>
                {line.area && known > start && (
                  <path
                    d={`${d}L${x(known)} ${y(Math.max(0, scale.min))}L${x(start)} ${y(Math.max(0, scale.min))}Z`}
                    fill={`url(#${gradient})`}
                  />
                )}
                <path
                  d={d}
                  fill="none"
                  stroke={line.color}
                  strokeWidth={line.width ?? 2}
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  strokeDasharray={line.dash ? "2 5" : undefined}
                />
                {line.end && last !== null && last !== undefined && (
                  <circle
                    cx={x(known)}
                    cy={y(last)}
                    r={4.5}
                    fill={line.color}
                    stroke="var(--panel)"
                    strokeWidth={2}
                  />
                )}
              </g>
            );
          })}
          {active !== null && (
            <g>
              <line x1={tipX} x2={tipX} y1={top} y2={top + plot} stroke="var(--faint)" />
              {lines.map((line) => {
                const value = line.values[active];
                return value === null || value === undefined ? null : (
                  <circle
                    key={line.id}
                    cx={tipX}
                    cy={y(value)}
                    r={4}
                    fill={line.color}
                    stroke="var(--panel)"
                    strokeWidth={2}
                  />
                );
              })}
            </g>
          )}
        </svg>
      )}
      {active !== null && (
        <div
          role="status"
          className="pointer-events-none absolute z-10 w-max max-w-60 rounded-xl border bg-raised px-3 py-2 text-13 shadow-(--shadow)"
          style={{ top: top + 4, ...(flip ? { right: width - tipX + 12 } : { left: tipX + 12 }) }}
        >
          {tooltip(active)}
        </div>
      )}
    </div>
  );
}

export function TipRows({
  title,
  rows,
}: {
  title: ReactNode;
  rows: { label: string; value: ReactNode; color?: string }[];
}) {
  return (
    <>
      <div className="mb-1 font-medium">{title}</div>
      {rows.map((row) => (
        <div key={row.label} className="flex items-center justify-between gap-5">
          <span className="flex items-center gap-1.5 text-soft">
            {row.color && (
              <span className="h-0.5 w-2.5 rounded-full" style={{ background: row.color }} />
            )}
            {row.label}
          </span>
          <span className="tab">{row.value}</span>
        </div>
      ))}
    </>
  );
}

export function Legend({
  items,
}: {
  items: { label: string; color: string; dash?: boolean; wash?: boolean }[];
}) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-13 text-soft">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          <span
            className={cx(
              "inline-block w-3.5",
              item.wash ? "h-2.5 rounded-[3px] opacity-25" : "border-t-2",
              item.dash && "border-dotted",
            )}
            style={item.wash ? { background: item.color } : { borderColor: item.color }}
          />
          {item.label}
        </span>
      ))}
    </div>
  );
}
