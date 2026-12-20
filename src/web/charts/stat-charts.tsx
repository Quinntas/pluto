import { useState, type ReactNode } from "react";
import { formatMonthShort, formatMonthYear } from "@core/dates.ts";
import type { Asset, Scenario } from "@core/invest.ts";
import { brl0, brlCompact } from "@core/money.ts";
import type { Backtest, SavingsMonth, Shift } from "@core/stats.ts";
import { cx } from "@web/ui/kit.tsx";
import { niceScale, useWidth } from "./time-chart.tsx";

/** Fixed colors per asset class, in the order of ASSET_IDS. Idle cash is neutral gray. */
export const ASSET_COLOR = [
  "var(--cat-1)",
  "var(--cat-2)",
  "var(--cat-3)",
  "var(--cat-4)",
  "var(--cat-5)",
];
export const IDLE_COLOR = "var(--spend)";

const percent = (value: number, digits = 0) =>
  `${(value * 100).toFixed(digits).replace(".", ",").replace("-", "−")}%`;

function Tooltip({
  at,
  width,
  side,
  children,
}: {
  at: number;
  width: number;
  side: "left" | "right";
  children: ReactNode;
}) {
  return (
    <div
      className="pointer-events-none absolute top-1 z-10 rounded-xl border bg-raised px-3 py-2 text-13 whitespace-nowrap shadow-(--shadow)"
      style={side === "right" ? { left: at + 8 } : { right: width - at + 8 }}
    >
      {children}
    </div>
  );
}

const Row = ({ label, value, swatch }: { label: string; value: ReactNode; swatch?: string }) => (
  <div className="flex items-center justify-between gap-6">
    <span className="flex items-center gap-2 text-soft">
      {swatch && <span className="size-2 rounded-full" style={{ background: swatch }} />}
      {label}
    </span>
    <span className="tab">{value}</span>
  </div>
);

export function Legend({ items }: { items: { label: string; color: string; dashed?: boolean }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-13 text-soft">
      {items.map((item) => (
        <span key={item.label} className="flex items-center gap-1.5">
          {item.dashed ? (
            <span className="w-3.5 border-t-2 border-dashed" style={{ borderColor: item.color }} />
          ) : (
            <span className="size-2.5 rounded-[3px]" style={{ background: item.color }} />
          )}
          {item.label}
        </span>
      ))}
    </div>
  );
}

/** Savings rate per month: above the line you kept money, below it you spent more than came in. */
export function RateBars({
  months,
  median,
  height = 200,
}: {
  months: SavingsMonth[];
  median: number | null;
  height?: number;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  // In percentage points, since the scale's ticks are whole numbers.
  const low = Math.min(0, ...months.map((item) => item.rate * 100));
  const high = Math.max(10, ...months.map((item) => item.rate * 100));
  const scale = niceScale(low, high);
  const min = scale.min;
  const left = 40;
  const top = 10;
  const bottom = 24;
  const plot = height - top - bottom;
  const slot = Math.max(1, width - left) / Math.max(1, months.length);
  const bar = Math.max(4, Math.min(22, slot * 0.56));
  const y = (fraction: number) => top + ((scale.max - fraction * 100) / (scale.max - min)) * plot;
  const active = hover === null ? null : months[hover];
  return (
    <div ref={ref} className="relative" style={{ height }} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line
                x1={left}
                x2={width}
                y1={y(tick / 100)}
                y2={y(tick / 100)}
                stroke={tick === 0 ? "var(--line-strong)" : "var(--line)"}
              />
              <text
                x={left - 8}
                y={y(tick / 100) + 4}
                textAnchor="end"
                className="tab fill-faint text-[11px]"
              >
                {percent(tick / 100)}
              </text>
            </g>
          ))}
          {months.map((item, index) => {
            const x = left + slot * (index + 0.5) - bar / 2;
            const y0 = y(Math.max(0, item.rate));
            const h = Math.max(1, Math.abs(y(item.rate) - y(0)));
            return (
              <rect
                key={item.month}
                x={x}
                y={y0}
                width={bar}
                height={h}
                rx={Math.min(4, bar / 2, h / 2)}
                fill={item.rate >= 0 ? "var(--jade)" : "var(--bad)"}
                opacity={(item.ignored ? 0.35 : 1) * (hover === null || hover === index ? 1 : 0.5)}
              />
            );
          })}
          {median !== null && (
            <>
              <line
                x1={left}
                x2={width}
                y1={y(median)}
                y2={y(median)}
                stroke="var(--ink)"
                strokeDasharray="4 4"
                opacity={0.6}
              />
              <text x={width} y={y(median) - 6} textAnchor="end" className="fill-soft text-[11px]">
                mediana {percent(median)}
              </text>
            </>
          )}
          {months.map((item, index) =>
            index % (slot < 34 ? 2 : 1) === 0 ? (
              <text
                key={item.month}
                x={left + slot * (index + 0.5)}
                y={height - 6}
                textAnchor="middle"
                className="fill-faint text-[11px]"
              >
                {formatMonthShort(item.month)}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {months.map((item, index) => (
        <div
          key={item.month}
          className="absolute inset-y-0"
          style={{ left: left + slot * index, width: slot }}
          onPointerEnter={() => setHover(index)}
        />
      ))}
      {active && hover !== null && (
        <Tooltip
          at={left + slot * (hover + (hover > months.length / 2 ? 0 : 1))}
          width={width}
          side={hover > months.length / 2 ? "left" : "right"}
        >
          <div className="mb-1 font-medium">
            {formatMonthYear(active.month)}
            {active.ignored && <span className="text-faint"> · atípico</span>}
          </div>
          <Row label="Guardou" value={percent(active.rate)} />
          <Row label="Entrou" value={<span className="money">{brl0(active.income)}</span>} />
          <Row label="Gastou" value={<span className="money">{brl0(active.spent)}</span>} />
        </Tooltip>
      )}
    </div>
  );
}

/**
 * Each past month as the app would have predicted it at the time: the 80% range as a bar, the
 * prediction as a tick and what really happened as a dot. Dots outside their bar were misses.
 */
export function BacktestChart({ data, height = 220 }: { data: Backtest; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const items = [
    ...data.points.map((point) => ({ ...point, next: false })),
    ...(data.next ? [{ month: "next", actual: 0, ...data.next, next: true }] : []),
  ];
  const scale = niceScale(0, Math.max(1, ...items.map((item) => Math.max(item.high, item.actual))));
  const left = 48;
  const top = 10;
  const bottom = 24;
  const plot = height - top - bottom;
  const slot = Math.max(1, width - left) / Math.max(1, items.length);
  const bar = Math.max(6, Math.min(26, slot * 0.5));
  const y = (value: number) => top + plot - (value / scale.max) * plot;
  const active = hover === null ? null : items[hover];
  return (
    <div ref={ref} className="relative" style={{ height }} onPointerLeave={() => setHover(null)}>
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={width} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
              <text
                x={left - 8}
                y={y(tick) + 4}
                textAnchor="end"
                className="axis tab fill-faint text-[11px]"
              >
                {brlCompact(tick).replace("R$ ", "")}
              </text>
            </g>
          ))}
          {items.map((item, index) => {
            const cx0 = left + slot * (index + 0.5);
            const inside = item.actual >= item.low && item.actual <= item.high;
            const lit = hover === null || hover === index;
            return (
              <g key={item.month} opacity={lit ? 1 : 0.45}>
                <rect
                  x={cx0 - bar / 2}
                  y={y(item.high)}
                  width={bar}
                  height={Math.max(2, y(item.low) - y(item.high))}
                  rx={4}
                  fill="var(--jade)"
                  opacity={item.next ? 0.12 : 0.2}
                  stroke={item.next ? "var(--jade)" : "none"}
                  strokeDasharray="3 3"
                />
                <line
                  x1={cx0 - bar / 2}
                  x2={cx0 + bar / 2}
                  y1={y(item.predicted)}
                  y2={y(item.predicted)}
                  stroke="var(--jade)"
                  strokeWidth={2}
                />
                {!item.next && (
                  <circle
                    cx={cx0}
                    cy={y(item.actual)}
                    r={4.5}
                    fill={inside ? "var(--ink)" : "var(--warn)"}
                    stroke="var(--panel)"
                    strokeWidth={2}
                  />
                )}
                <text
                  x={cx0}
                  y={height - 6}
                  textAnchor="middle"
                  className={cx("text-[11px]", item.next ? "fill-ink font-medium" : "fill-faint")}
                >
                  {item.next ? "próximo" : formatMonthShort(item.month)}
                </text>
              </g>
            );
          })}
        </svg>
      )}
      {items.map((item, index) => (
        <div
          key={item.month}
          className="absolute inset-y-0"
          style={{ left: left + slot * index, width: slot }}
          onPointerEnter={() => setHover(index)}
        />
      ))}
      {active && hover !== null && (
        <Tooltip
          at={left + slot * (hover + (hover > items.length / 2 ? 0 : 1))}
          width={width}
          side={hover > items.length / 2 ? "left" : "right"}
        >
          <div className="mb-1 font-medium">
            {active.next ? "Próximo mês normal" : formatMonthYear(active.month)}
          </div>
          {!active.next && (
            <Row
              label="Gasto real"
              swatch="var(--ink)"
              value={<span className="money">{brl0(active.actual)}</span>}
            />
          )}
          <Row
            label="Previsto"
            swatch="var(--jade)"
            value={<span className="money">{brl0(active.predicted)}</span>}
          />
          <Row
            label="Faixa de 80%"
            value={
              <span className="money">
                {brl0(active.low)} – {brl0(active.high)}
              </span>
            }
          />
        </Tooltip>
      )}
    </div>
  );
}

/** Small bars with the level of each segment drawn as a step line. */
export function ShiftSpark({ shift, height = 56 }: { shift: Shift; height?: number }) {
  const [ref, width] = useWidth();
  const max = Math.max(1, ...shift.history.map((item) => item.value), ...shift.levels);
  const slot = width / Math.max(1, shift.history.length);
  const bar = Math.max(3, Math.min(14, slot * 0.55));
  const y = (value: number) => 3 + (height - 6) * (1 - value / max);
  const start = shift.history.findIndex((item) => item.month === shift.month);
  const steps = shift.levels
    .map(
      (level, index) =>
        `${index === 0 ? "M" : "L"}${slot * index},${y(level)}H${slot * (index + 1)}`,
    )
    .join("");
  return (
    <div ref={ref} style={{ height }} aria-hidden="true">
      {width > 0 && (
        <svg width={width} height={height} className="block">
          {shift.history.map((item, index) => (
            <rect
              key={item.month}
              x={slot * (index + 0.5) - bar / 2}
              y={y(item.value)}
              width={bar}
              height={Math.max(1, height - 3 - y(item.value))}
              rx={Math.min(3, bar / 2)}
              fill="var(--spend)"
              opacity={index >= start ? 0.85 : 0.4}
            />
          ))}
          <path d={steps} fill="none" stroke="var(--ink)" strokeWidth={2} strokeLinejoin="round" />
        </svg>
      )}
    </div>
  );
}

/**
 * Risk against expected return after tax and inflation. The line is the best mix for each risk
 * level; the dots are the single classes; the ring is the suggested portfolio.
 */
export function FrontierChart({
  frontier,
  assets,
  chosen,
  height = 260,
}: {
  frontier: { share: number; real: number; vol: number }[];
  assets: Asset[];
  chosen: { real: number; vol: number; share: number };
  height?: number;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<string | null>(null);
  const points = [...frontier, ...assets, chosen];
  const xs = niceScale(0, Math.max(...points.map((point) => point.vol)) * 1.05);
  const lowY = Math.floor(Math.min(...points.map((point) => point.real)) - 0.5);
  const highY = Math.ceil(Math.max(...points.map((point) => point.real)) + 0.5);
  const left = 40;
  const right = 16;
  const top = 12;
  const bottom = 34;
  const x = (vol: number) => left + (vol / xs.max) * (width - left - right);
  const y = (real: number) => top + ((highY - real) / (highY - lowY)) * (height - top - bottom);
  const ticksY = Array.from({ length: highY - lowY + 1 }, (_, index) => lowY + index).filter(
    (tick, _, all) => all.length <= 6 || tick % 2 === 0,
  );
  const fmt = (value: number) => `${value.toFixed(1).replace(".", ",")}%`;
  return (
    <div ref={ref} className="relative" style={{ height }}>
      {width > 0 && (
        <svg
          width={width}
          height={height}
          className="block overflow-visible"
          role="img"
          aria-label={`Carteira sugerida: retorno esperado de ${fmt(chosen.real)} ao ano acima da inflação, oscilação de ${fmt(chosen.vol)}.`}
        >
          {ticksY.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
              <text
                x={left - 8}
                y={y(tick) + 4}
                textAnchor="end"
                className="tab fill-faint text-[11px]"
              >
                {tick}%
              </text>
            </g>
          ))}
          {xs.ticks.map((tick) => (
            <text
              key={tick}
              x={x(tick)}
              y={height - 18}
              textAnchor="middle"
              className="tab fill-faint text-[11px]"
            >
              {tick}%
            </text>
          ))}
          <text
            x={width - right}
            y={height - 2}
            textAnchor="end"
            className="fill-faint text-[11px]"
          >
            oscilação por ano →
          </text>
          <polyline
            points={frontier.map((point) => `${x(point.vol)},${y(point.real)}`).join(" ")}
            fill="none"
            stroke="var(--jade)"
            strokeWidth={2}
            strokeLinejoin="round"
          />
          {assets.map((asset, index) => (
            <g
              key={asset.id}
              onPointerEnter={() => setHover(asset.id)}
              onPointerLeave={() => setHover(null)}
            >
              <circle cx={x(asset.vol)} cy={y(asset.real)} r={12} fill="transparent" />
              <circle
                cx={x(asset.vol)}
                cy={y(asset.real)}
                r={5}
                fill={ASSET_COLOR[index]}
                stroke="var(--panel)"
                strokeWidth={2}
              />
              <text
                x={x(asset.vol) + (x(asset.vol) > width - 130 ? -9 : 9)}
                y={y(asset.real) + 4}
                textAnchor={x(asset.vol) > width - 130 ? "end" : "start"}
                className={cx("text-[11px]", hover === asset.id ? "fill-ink" : "fill-soft")}
              >
                {asset.name}
                {hover === asset.id && ` · ${fmt(asset.real)}`}
              </text>
            </g>
          ))}
          <circle
            cx={x(chosen.vol)}
            cy={y(chosen.real)}
            r={8}
            fill="none"
            stroke="var(--ink)"
            strokeWidth={2}
          />
          <circle cx={x(chosen.vol)} cy={y(chosen.real)} r={3.5} fill="var(--ink)" />
          <text
            x={x(chosen.vol)}
            y={y(chosen.real) - 14}
            textAnchor="middle"
            className="fill-ink text-[12px] font-medium"
          >
            Sugerida · {fmt(chosen.real)}
          </text>
        </svg>
      )}
    </div>
  );
}

const SCENARIO_COLOR: Record<Scenario["id"], string> = {
  now: "var(--spend)",
  pos: "var(--cat-2)",
  plan: "var(--jade)",
};

/** The median path of each choice over the years, with the likely range of the suggested one. */
export function ScenarioChart({
  scenarios,
  startYear,
  height = 240,
}: {
  scenarios: Scenario[];
  startYear: number;
  height?: number;
}) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const plan = scenarios.find((item) => item.id === "plan");
  const years = plan?.years.length ?? 0;
  const scale = niceScale(
    0,
    Math.max(
      1,
      ...scenarios.flatMap((item) => item.years.map((point) => point.p50)),
      ...(plan?.years.map((point) => point.p90) ?? []),
    ),
  );
  const left = 52;
  const right = 12;
  const top = 10;
  const bottom = 24;
  const plot = height - top - bottom;
  const step = (width - left - right) / Math.max(1, years - 1);
  const x = (year: number) => left + step * year;
  const y = (value: number) => top + plot - (value / scale.max) * plot;
  const band =
    plan && plan.years.length > 1
      ? `M${plan.years.map((point) => `${x(point.year)},${y(point.p90)}`).join("L")}L${plan.years
          .toReversed()
          .map((point) => `${x(point.year)},${y(point.p10)}`)
          .join("L")}Z`
      : "";
  const labelEvery = Math.ceil(years / Math.max(2, Math.floor((width - left) / 48)));
  return (
    <div
      ref={ref}
      className="relative"
      style={{ height }}
      onPointerMove={(event) => {
        const box = event.currentTarget.getBoundingClientRect();
        const index = Math.round((event.clientX - box.left - left) / step);
        setHover(Math.max(0, Math.min(years - 1, index)));
      }}
      onPointerLeave={() => setHover(null)}
    >
      {width > 0 && (
        <svg width={width} height={height} className="block overflow-visible" aria-hidden="true">
          {scale.ticks.map((tick) => (
            <g key={tick}>
              <line x1={left} x2={width - right} y1={y(tick)} y2={y(tick)} stroke="var(--line)" />
              <text
                x={left - 8}
                y={y(tick) + 4}
                textAnchor="end"
                className="axis tab fill-faint text-[11px]"
              >
                {brlCompact(tick).replace("R$ ", "")}
              </text>
            </g>
          ))}
          {band && <path d={band} fill="var(--jade)" opacity={0.12} />}
          {scenarios.map((item) => (
            <polyline
              key={item.id}
              points={item.years.map((point) => `${x(point.year)},${y(point.p50)}`).join(" ")}
              fill="none"
              stroke={SCENARIO_COLOR[item.id]}
              strokeWidth={2}
              strokeLinejoin="round"
            />
          ))}
          {hover !== null && (
            <line
              x1={x(hover)}
              x2={x(hover)}
              y1={top}
              y2={top + plot}
              stroke="var(--line-strong)"
            />
          )}
          {hover !== null &&
            scenarios.map((item) => {
              const point = item.years[hover];
              return point ? (
                <circle
                  key={item.id}
                  cx={x(hover)}
                  cy={y(point.p50)}
                  r={4}
                  fill={SCENARIO_COLOR[item.id]}
                  stroke="var(--panel)"
                  strokeWidth={2}
                />
              ) : null;
            })}
          {plan?.years.map((point) =>
            point.year % labelEvery === 0 ? (
              <text
                key={point.year}
                x={x(point.year)}
                y={height - 6}
                textAnchor="middle"
                className="fill-faint text-[11px]"
              >
                {startYear + point.year}
              </text>
            ) : null,
          )}
        </svg>
      )}
      {hover !== null && (
        <Tooltip at={x(hover)} width={width} side={hover > years / 2 ? "left" : "right"}>
          <div className="mb-1 font-medium">{startYear + hover}, em dinheiro de hoje</div>
          {scenarios.map((item) => (
            <Row
              key={item.id}
              label={item.label}
              swatch={SCENARIO_COLOR[item.id]}
              value={<span className="money">{brl0(item.years[hover]?.p50 ?? 0)}</span>}
            />
          ))}
          {plan?.years[hover] && (
            <div className="mt-1 text-faint">
              Sugerida, 8 em 10 futuros:{" "}
              <span className="money">
                {brl0(plan.years[hover].p10)} – {brl0(plan.years[hover].p90)}
              </span>
            </div>
          )}
        </Tooltip>
      )}
    </div>
  );
}

export const scenarioColor = (id: Scenario["id"]) => SCENARIO_COLOR[id];
