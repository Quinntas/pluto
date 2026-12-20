import { useState } from "react";
import { formatMonthShort, formatMonthYear } from "@core/dates.ts";
import { brl0, brlCompact } from "@core/money.ts";
import type { Outlook } from "@core/outlook.ts";
import { cx } from "@web/ui/kit.tsx";
import { niceScale, useWidth } from "./time-chart.tsx";

interface Column {
  month: string;
  kind: "past" | "ignored" | "now" | "ahead";
  value: number;
  p10?: number;
  p50?: number;
  p90?: number;
}

/**
 * Past months as columns, then the next months as a band (the likely range, 10th to 90th
 * percentile) around a dashed median line. The current month shows what is spent so far and where
 * it is heading. Compact mode drops axes and labels for small multiples.
 */
export function OutlookChart({
  outlook,
  height = 220,
  compact = false,
}: {
  outlook: Outlook;
  height?: number;
  compact?: boolean;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const [now, ...ahead] = outlook.projection;
  const columns: Column[] = [
    ...outlook.history.map((item) => ({
      month: item.month,
      kind: item.ignored ? ("ignored" as const) : ("past" as const),
      value: item.value,
    })),
    ...(now ? [{ ...now, kind: "now" as const, value: outlook.current }] : []),
    ...ahead.map((point) => ({ ...point, kind: "ahead" as const, value: 0 })),
  ];
  const narrow = width > 0 && width < 420 && !compact;
  const shown = narrow ? columns.slice(-12) : columns;
  const scale = niceScale(
    0,
    Math.max(1, ...shown.map((item) => Math.max(item.value, item.p90 ?? 0))),
  );
  const left = compact ? 2 : 48;
  const top = compact ? 4 : 10;
  const bottom = compact ? 2 : 24;
  const plot = height - top - bottom;
  const slot = Math.max(1, width - left - (compact ? 2 : 6)) / Math.max(1, shown.length);
  const bar = Math.max(2, Math.min(compact ? 9 : 22, slot * 0.56));
  const y = (value: number) => top + plot - (Math.max(0, value) / scale.max) * plot;
  const x = (index: number) => left + slot * (index + 0.5);
  const firstAhead = shown.findIndex((item) => item.kind === "now" || item.kind === "ahead");
  const band = shown.flatMap((item, index) =>
    item.p50 === undefined
      ? []
      : [{ index, p10: item.p10 ?? 0, p50: item.p50, p90: item.p90 ?? 0 }],
  );
  const area =
    band.length > 1
      ? `M${band.map((point) => `${x(point.index)},${y(point.p90)}`).join("L")}L${band
          .toReversed()
          .map((point) => `${x(point.index)},${y(point.p10)}`)
          .join("L")}Z`
      : "";
  const line = band.map((point) => `${x(point.index)},${y(point.p50)}`).join(" ");
  const column = (center: number, value: number) => {
    const h = top + plot - y(value);
    if (h < 0.5) return null;
    const r = Math.min(4, h, bar / 2);
    const x0 = center - bar / 2;
    const y0 = top + plot - h;
    return `M${x0} ${top + plot}V${y0 + r}Q${x0} ${y0} ${x0 + r} ${y0}H${x0 + bar - r}Q${x0 + bar} ${y0} ${x0 + bar} ${y0 + r}V${top + plot}Z`;
  };
  const active = hover === null ? null : shown[hover];

  return (
    <div ref={ref} className="relative" style={{ height }} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          {!compact &&
            scale.ticks.map((tick) => (
              <g key={tick}>
                <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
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
          {compact && (
            <line x1={0} x2={width} y1={top + plot} y2={top + plot} stroke="var(--line)" />
          )}
          {firstAhead > 0 && (
            <rect
              x={left + slot * firstAhead}
              y={top}
              width={slot * (shown.length - firstAhead)}
              height={plot}
              fill="var(--sunken)"
              opacity={0.55}
              rx={6}
            />
          )}
          {area && <path d={area} fill="var(--jade)" opacity={0.14} />}
          {shown.map((item, index) => {
            const path = column(x(index), item.value);
            if (!path || item.kind === "ahead") return null;
            const lit = hover === null || hover === index;
            return (
              <path
                key={item.month}
                d={path}
                fill={item.kind === "now" ? "var(--jade)" : "var(--spend)"}
                opacity={(item.kind === "ignored" ? 0.3 : 1) * (lit ? 1 : 0.5)}
              />
            );
          })}
          {line && (
            <polyline
              points={line}
              fill="none"
              stroke="var(--jade)"
              strokeWidth={2}
              strokeDasharray="4 4"
              strokeLinecap="round"
            />
          )}
          {!compact &&
            band.map((point) => (
              <circle
                key={point.index}
                cx={x(point.index)}
                cy={y(point.p50)}
                r={hover === point.index ? 4.5 : 3}
                fill="var(--jade)"
                stroke="var(--panel)"
                strokeWidth={2}
              />
            ))}
          {!compact &&
            shown.map((item, index) =>
              index % (narrow ? 2 : shown.length > 14 ? 2 : 1) === 0 ? (
                <text
                  key={item.month}
                  x={x(index)}
                  y={height - 6}
                  textAnchor="middle"
                  className={cx(
                    "text-[11px]",
                    item.kind === "now" ? "fill-ink font-medium" : "fill-faint",
                  )}
                >
                  {formatMonthShort(item.month)}
                </text>
              ) : null,
            )}
        </svg>
      )}
      {!compact &&
        shown.map((item, index) => (
          <div
            key={item.month}
            className="absolute inset-y-0"
            style={{ left: left + slot * index, width: slot }}
            onPointerEnter={() => setHover(index)}
          />
        ))}
      {active && !compact && (
        <div
          className="pointer-events-none absolute top-1 z-10 rounded-xl border bg-raised px-3 py-2 text-13 whitespace-nowrap shadow-(--shadow)"
          style={
            (hover ?? 0) > shown.length / 2
              ? { right: width - (left + slot * (hover ?? 0)) + 6 }
              : { left: left + slot * ((hover ?? 0) + 1) + 6 }
          }
        >
          <div className="mb-1 font-medium">
            {formatMonthYear(active.month)}
            {active.kind === "ignored" && <span className="text-faint"> · atípico</span>}
          </div>
          {active.kind === "past" || active.kind === "ignored" ? (
            <Line label="Gasto" value={brl0(active.value)} />
          ) : (
            <>
              {active.kind === "now" && <Line label="Até agora" value={brl0(active.value)} />}
              <Line label="Previsto" value={brl0(active.p50 ?? 0)} />
              <Line
                label="Faixa provável"
                value={`${brl0(active.p10 ?? 0)} – ${brl0(active.p90 ?? 0)}`}
              />
            </>
          )}
        </div>
      )}
    </div>
  );
}

const Line = ({ label, value }: { label: string; value: string }) => (
  <div className="flex justify-between gap-6">
    <span className="text-soft">{label}</span>
    <span className="tab">{value}</span>
  </div>
);
