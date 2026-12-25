import { useState, type ReactNode } from "react";
import {
  addDays,
  dayOf,
  daysInMonth,
  diffDays,
  formatMonthShort,
  formatMonthYear,
  formatWeekday,
} from "@core/dates.ts";
import { brl0, brlCompact, pct } from "@core/money.ts";
import type { MonthTotals } from "@core/view.ts";
import { cx, M, Tip } from "@web/ui/kit.tsx";
import { niceScale, useWidth } from "./time-chart.tsx";

/** Income and spending side by side for each month. Pick a month by clicking it. */
export function MonthColumns({
  months,
  selected,
  onSelect,
  mode = "both",
  label = "Gasto",
  height = 210,
}: {
  months: Pick<MonthTotals, "month" | "income" | "spent">[];
  selected: string;
  onSelect: (month: string) => void;
  mode?: "both" | "spent";
  /** What the spending column is called. */
  label?: string;
  height?: number;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const both = mode === "both";
  const shown = width > 0 && width < 480 ? months.slice(-7) : months;
  const scale = niceScale(
    0,
    Math.max(1, ...shown.flatMap((item) => (both ? [item.income, item.spent] : [item.spent]))),
  );
  const left = 52;
  const top = 8;
  const plot = height - top - 26;
  const slot = Math.max(1, width - left) / Math.max(1, shown.length);
  const bar = Math.min(both ? 14 : 24, slot * (both ? 0.3 : 0.5));
  const size = (value: number) => (Math.max(0, value) / scale.max) * plot;
  const column = (x: number, value: number, fill: string, opacity: number) => {
    const h = size(value);
    const r = Math.min(4, h, bar / 2);
    const y = top + plot - h;
    return h < 0.5 ? null : (
      <path
        d={`M${x} ${top + plot}V${y + r}Q${x} ${y} ${x + r} ${y}H${x + bar - r}Q${x + bar} ${y} ${x + bar} ${y + r}V${top + plot}Z`}
        fill={fill}
        opacity={opacity}
      />
    );
  };
  const active = shown.find((item) => item.month === hover);
  const at = active ? shown.indexOf(active) : 0;
  return (
    <div ref={ref} className="relative" style={{ height }} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} className="block" aria-hidden="true">
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width}
                y1={top + plot - size(tick)}
                y2={top + plot - size(tick)}
                stroke="var(--line)"
              />
              <text
                x={left - 10}
                y={top + plot - size(tick) + 4}
                textAnchor="end"
                className="axis tab fill-faint text-[11px]"
              >
                {brlCompact(tick).replace("R$ ", "")}
              </text>
            </g>
          ))}
          {shown.map((item, index) => {
            const center = left + slot * (index + 0.5);
            const opacity = item.month === selected || item.month === hover ? 1 : 0.55;
            return (
              <g key={item.month}>
                {both && column(center - bar - 1, item.income, "var(--jade)", opacity)}
                {column(both ? center + 1 : center - bar / 2, item.spent, "var(--spend)", opacity)}
                <text
                  x={center}
                  y={height - 6}
                  textAnchor="middle"
                  className={cx(
                    "text-[11px]",
                    item.month === selected ? "fill-ink font-medium" : "fill-faint",
                  )}
                >
                  {formatMonthShort(item.month)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {shown.map((item, index) => (
        <button
          key={item.month}
          type="button"
          className="absolute inset-y-0 rounded-lg hover:bg-ink/3"
          style={{ left: left + slot * index, width: slot }}
          aria-pressed={item.month === selected}
          aria-label={`${formatMonthYear(item.month)}: ${both ? `${brl0(item.income)} in, ` : ""}${brl0(item.spent)} spent`}
          onPointerEnter={() => setHover(item.month)}
          onClick={() => onSelect(item.month)}
        />
      ))}
      {active && (
        <div
          className="pointer-events-none absolute top-2 z-10 rounded-xl border bg-raised px-3 py-2 text-13 whitespace-nowrap shadow-(--shadow)"
          style={
            at > shown.length / 2
              ? { right: width - (left + slot * at) + 6 }
              : { left: left + slot * (at + 1) + 6 }
          }
        >
          <div className="mb-1 font-medium">{formatMonthYear(active.month)}</div>
          {both && <Row label="Entrou" value={brl0(active.income)} />}
          <Row label={label} value={brl0(active.spent)} />
          {both && <Row label="Sobrou" value={brl0(active.income - active.spent)} />}
        </div>
      )}
    </div>
  );
}

const Row = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-5">
    <span className="text-soft">{label}</span>
    <span className="tab money">{value}</span>
  </div>
);

export interface FlowNode {
  id: string;
  label: string;
  value: number;
  keep?: boolean;
}

/** Where a month's money came from and where it went. Ribbon thickness is the amount. */
export function Flow({
  sources,
  targets,
  height = 380,
}: {
  sources: FlowNode[];
  targets: FlowNode[];
  height?: number;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const total = Math.max(
    1,
    sources.reduce((sum, node) => sum + node.value, 0),
    targets.reduce((sum, node) => sum + node.value, 0),
  );
  const compact = width < 560;
  const gap = 12;
  const usable = height - gap * Math.max(sources.length, targets.length, 1) - 16;
  const thick = (value: number) => Math.max(1.5, (value / total) * usable);
  const stack = (nodes: FlowNode[]) => {
    const sum =
      nodes.reduce((value, node) => value + thick(node.value), 0) + gap * (nodes.length - 1);
    let y = (height - sum) / 2;
    return nodes.map((node) => {
      const box = { node, y, h: thick(node.value) };
      y += box.h + gap;
      return box;
    });
  };
  const bar = 6;
  const valueText = (value: number) =>
    compact ? brlCompact(value).replace("R$ ", "") : brl0(value);
  // Room for the longest "label value" on the right (12px text is ~6.6px a character).
  const labelRight = Math.min(
    width * 0.45,
    Math.max(
      compact ? 110 : 160,
      ...targets.map((node) => (node.label.length + valueText(node.value).length) * 6.6 + 30),
    ),
  );
  const labelLeft = compact ? 0 : 130;
  const x0 = labelLeft;
  const x2 = Math.max(x0 + 80, width - labelRight);
  const x1 = x0 + (x2 - x0) * 0.42;
  const left = stack(sources);
  const right = stack(targets);
  const sumLeft = left.reduce((sum, box) => sum + box.h, 0);
  const sumRight = right.reduce((sum, box) => sum + box.h, 0);
  const hubHeight = Math.max(sumLeft, sumRight);
  const hubY = (height - hubHeight) / 2;
  const ribbon = (ax: number, ay: number, bx: number, by: number, ah: number, bh: number) => {
    const mid = (ax + bx) / 2;
    return `M${ax} ${ay}C${mid} ${ay} ${mid} ${by} ${bx} ${by}V${by + bh}C${mid} ${by + bh} ${mid} ${ay + ah} ${ax} ${ay + ah}Z`;
  };
  // Where each ribbon meets the hub, stacked in the same order as the nodes.
  const atHub = (boxes: { h: number }[], start: number) =>
    boxes.map((_, index) => start + boxes.slice(0, index).reduce((sum, box) => sum + box.h, 0));
  const inAt = atHub(left, hubY + (hubHeight - sumLeft) / 2);
  const outAt = atHub(right, hubY + (hubHeight - sumRight) / 2);
  const fade = (id: string) => (hover && hover !== id ? 0.07 : 0.18);
  return (
    <div ref={ref} style={{ height }} className="relative">
      {width > 0 && (
        <svg
          width={width}
          height={height}
          className="block"
          role="img"
          aria-label={`Entradas: ${sources.map((node) => `${node.label} ${brl0(node.value)}`).join(", ")}. Saídas: ${targets.map((node) => `${node.label} ${brl0(node.value)}`).join(", ")}.`}
        >
          {left.map(({ node, y, h }, index) => {
            const d = ribbon(x0 + bar, y, x1, inAt[index] ?? 0, h, h);
            return (
              <g
                key={node.id}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover(null)}
              >
                <path d={d} fill="var(--jade)" opacity={fade(node.id)} />
                <rect x={x0} y={y} width={bar} height={h} rx={2} fill="var(--jade)" />
                {!compact && (
                  <text x={x0 - 12} y={y + h / 2} textAnchor="end" className="text-[12px]">
                    <tspan x={x0 - 12} dy="-0.15em" className="fill-ink">
                      {node.label}
                    </tspan>
                    <tspan x={x0 - 12} dy="1.25em" className="money tab fill-faint">
                      {brl0(node.value)}
                    </tspan>
                  </text>
                )}
              </g>
            );
          })}
          <rect
            x={x1}
            y={hubY}
            width={bar}
            height={hubHeight}
            rx={2}
            fill="var(--ink)"
            opacity={0.7}
          />
          {right.map(({ node, y, h }, index) => {
            const d = ribbon(x1 + bar, outAt[index] ?? 0, x2, y, h, h);
            const color = node.keep ? "var(--jade)" : "var(--spend)";
            return (
              <g
                key={node.id}
                onPointerEnter={() => setHover(node.id)}
                onPointerLeave={() => setHover(null)}
              >
                <path d={d} fill={color} opacity={fade(node.id) + (node.keep ? 0.1 : 0)} />
                <rect x={x2} y={y} width={bar} height={h} rx={2} fill={color} />
                <text
                  x={x2 + bar + 10}
                  y={y + h / 2 + 4}
                  className={cx("text-[12px]", node.keep ? "fill-ink font-medium" : "fill-ink")}
                >
                  {node.label}
                  <tspan dx="8" className="money tab fill-faint font-normal">
                    {valueText(node.value)}
                  </tspan>
                </text>
              </g>
            );
          })}
        </svg>
      )}
    </div>
  );
}

/** One square per day, stronger when more was spent. */
export function SpendCalendar({
  month,
  today,
  byDay,
  onPick,
}: {
  month: string;
  today: string;
  byDay: Map<string, number>;
  onPick: (date: string) => void;
}) {
  const days = daysInMonth(month);
  const offset = (new Date(`${month}-01T00:00:00Z`).getUTCDay() + 6) % 7;
  const values = [...byDay.values()].filter((value) => value > 0).sort((a, b) => a - b);
  const peak = values[Math.floor(values.length * 0.92)] ?? 1;
  return (
    <div className="grid grid-cols-7 gap-1.5" role="group" aria-label="Gastos por dia">
      {["S", "T", "Q", "Q", "S", "S", "D"].map((name, index) => (
        // eslint-disable-next-line react/no-array-index-key
        <div key={index} className="pb-0.5 text-center text-2xs text-faint">
          {name}
        </div>
      ))}
      {Array.from({ length: offset }, (_, index) => (
        <div key={`pad-${index}`} />
      ))}
      {Array.from({ length: days }, (_, index) => {
        const date = addDays(`${month}-01`, index);
        const value = Math.max(0, byDay.get(date) ?? 0);
        const future = diffDays(today, date) > 0;
        const strength = value ? 14 + Math.min(1, value / peak) * 62 : 0;
        return (
          <Tip
            key={date}
            text={
              <>
                <span className="font-medium">{formatWeekday(date)}</span>
                <br />
                <M>{future ? "Ainda não chegou" : brl0(value)}</M>
              </>
            }
          >
            <button
              type="button"
              disabled={future || !value}
              onClick={() => onPick(date)}
              aria-label={`${formatWeekday(date)}, ${brl0(value)}`}
              className={cx(
                "tab flex aspect-[1.35] items-center justify-center rounded-md text-2xs disabled:opacity-100",
                date === today && "shadow-[0_0_0_1.5px_var(--jade)]",
                future ? "text-faint/60" : strength > 46 ? "text-bg" : "text-soft",
              )}
              style={{
                background: future
                  ? "transparent"
                  : value
                    ? `color-mix(in oklch, var(--ink) ${strength}%, var(--sunken))`
                    : "var(--sunken)",
              }}
            >
              {dayOf(date)}
            </button>
          </Tip>
        );
      })}
    </div>
  );
}

/** Shares of a whole in fixed colors. Names and values are always printed below the bar. */
export function Shares({ parts }: { parts: { label: string; value: number; note?: ReactNode }[] }) {
  const total = parts.reduce((sum, part) => sum + part.value, 0);
  if (!total) return null;
  return (
    <div>
      <div className="flex h-7 gap-0.5" aria-hidden="true">
        {parts.map((part, index) => (
          <div
            key={part.label}
            className="rounded-sm first:rounded-l-lg last:rounded-r-lg"
            style={{
              width: `${(part.value / total) * 100}%`,
              minWidth: 4,
              background: `var(--cat-${(index % 5) + 1})`,
            }}
          />
        ))}
      </div>
      <dl className="mt-4 grid gap-x-8 gap-y-2.5 sm:grid-cols-2">
        {parts.map((part, index) => (
          <div key={part.label} className="flex items-center gap-2.5">
            <span
              className="size-2.5 shrink-0 rounded-[3px]"
              style={{ background: `var(--cat-${(index % 5) + 1})` }}
            />
            <dt className="min-w-0 truncate">{part.label}</dt>
            <dd className="tab ml-auto whitespace-nowrap">
              <M>{brl0(part.value)}</M>
              <span className="ml-2 inline-block w-11 text-right text-faint">
                {pct(Math.round((part.value / total) * 100))}
              </span>
            </dd>
          </div>
        ))}
      </dl>
    </div>
  );
}

export function Spark({
  values,
  width = 72,
  height = 22,
  tone = "var(--jade)",
}: {
  values: number[];
  width?: number;
  height?: number;
  tone?: string;
}) {
  if (values.length < 2) return null;
  const low = Math.min(...values);
  const range = Math.max(...values) - low || 1;
  const points = values.map(
    (value, index) =>
      `${((index / (values.length - 1)) * (width - 4) + 2).toFixed(1)},${(height - 3 - ((value - low) / range) * (height - 6)).toFixed(1)}`,
  );
  return (
    <svg width={width} height={height} aria-hidden="true" className="shrink-0">
      <polyline
        points={points.join(" ")}
        fill="none"
        stroke={tone}
        strokeWidth={1.5}
        strokeLinejoin="round"
        strokeLinecap="round"
      />
    </svg>
  );
}
