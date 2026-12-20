import { useState } from "react";
import { formatMonthShort, formatMonthYear } from "@core/dates.ts";
import { brl0, brlCompact } from "@core/money.ts";
import type { Payslip } from "@core/types.ts";
import { niceScale, useWidth } from "./time-chart.tsx";

const KIND: Record<Payslip["kind"], string> = {
  salary: "Salário",
  thirteenth: "13º salário",
  "thirteenth-advance": "Adiantamento do 13º",
  vacation: "Férias",
  other: "Outro",
};

interface Bar {
  month: string;
  net: number;
  taxes: number;
  other: number;
  slips: Payslip[];
}

/**
 * Each month's gross pay as one column: what reached you at the bottom and what went to INSS and
 * income tax on top. Advances paid earlier (vacation, the first half of the 13th) count as received.
 */
export function PayChart({ payslips, height = 220 }: { payslips: Payslip[]; height?: number }) {
  const [ref, width] = useWidth();
  const [hover, setHover] = useState<number | null>(null);
  const byMonth = new Map<string, Bar>();
  for (const slip of payslips) {
    const bar = byMonth.get(slip.month) ?? {
      month: slip.month,
      net: 0,
      taxes: 0,
      other: 0,
      slips: [],
    };
    bar.net += slip.net + slip.advances;
    bar.taxes += slip.inss + slip.irrf;
    bar.other += slip.otherDeductions;
    bar.slips.push(slip);
    byMonth.set(slip.month, bar);
  }
  const all = [...byMonth.values()].sort((a, b) => (a.month < b.month ? -1 : 1));
  const bars = width > 0 && width < 480 ? all.slice(-9) : all.slice(-18);
  const scale = niceScale(0, Math.max(1, ...bars.map((bar) => bar.net + bar.taxes + bar.other)));
  const left = 48;
  const top = 8;
  const plot = height - top - 24;
  const slot = Math.max(1, width - left) / Math.max(1, bars.length);
  const size = Math.max(4, Math.min(22, slot * 0.56));
  const h = (value: number) => (Math.max(0, value) / scale.max) * plot;
  const active = hover === null ? null : bars[hover];

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-x-4 gap-y-1 text-13 text-soft">
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-jade" />
          Líquido recebido
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm bg-spend" />
          INSS e IR
        </span>
      </div>
      <div ref={ref} className="relative" style={{ height }} onPointerLeave={() => setHover(null)}>
        {width > 0 && (
          <svg width={width} height={height} className="block" aria-hidden="true">
            {scale.ticks.map((tick) => (
              <g key={tick}>
                <line
                  x1={left}
                  x2={width}
                  y1={top + plot - h(tick)}
                  y2={top + plot - h(tick)}
                  stroke="var(--line)"
                />
                <text
                  x={left - 10}
                  y={top + plot - h(tick) + 4}
                  textAnchor="end"
                  className="axis tab fill-faint text-[11px]"
                >
                  {brlCompact(tick).replace("R$ ", "")}
                </text>
              </g>
            ))}
            {bars.map((bar, index) => {
              const x = left + slot * (index + 0.5) - size / 2;
              const netHeight = h(bar.net);
              const taxHeight = h(bar.taxes);
              const base = top + plot;
              const r = Math.min(4, size / 2);
              const lit = hover === null || hover === index ? 1 : 0.5;
              // The top segment carries the rounded end; a 2px gap separates the two.
              const upper = taxHeight > 2.5;
              const netTop = base - netHeight;
              const taxTop = netTop - 2 - (upper ? taxHeight - 2 : 0);
              return (
                <g key={bar.month} opacity={lit}>
                  <path
                    d={
                      upper
                        ? `M${x} ${base}V${netTop}H${x + size}V${base}Z`
                        : `M${x} ${base}V${netTop + r}Q${x} ${netTop} ${x + r} ${netTop}H${x + size - r}Q${x + size} ${netTop} ${x + size} ${netTop + r}V${base}Z`
                    }
                    fill="var(--jade)"
                  />
                  {upper && (
                    <path
                      d={`M${x} ${netTop - 2}V${taxTop + r}Q${x} ${taxTop} ${x + r} ${taxTop}H${x + size - r}Q${x + size} ${taxTop} ${x + size} ${taxTop + r}V${netTop - 2}Z`}
                      fill="var(--spend)"
                    />
                  )}
                  {(index % (bars.length > 12 ? 2 : 1) === 0 || index === bars.length - 1) && (
                    <text
                      x={x + size / 2}
                      y={height - 6}
                      textAnchor="middle"
                      className="fill-faint text-[11px]"
                    >
                      {formatMonthShort(bar.month)}
                    </text>
                  )}
                </g>
              );
            })}
          </svg>
        )}
        {bars.map((bar, index) => (
          <div
            key={bar.month}
            role="img"
            aria-label={`${formatMonthYear(bar.month)}: ${brl0(bar.net)} líquido, ${brl0(bar.taxes)} de INSS e IR`}
            className="absolute inset-y-0"
            style={{ left: left + slot * index, width: slot }}
            onPointerEnter={() => setHover(index)}
          />
        ))}
        {active && (
          <div
            className="pointer-events-none absolute top-1 z-10 rounded-xl border bg-raised px-3 py-2 text-13 whitespace-nowrap shadow-(--shadow)"
            style={
              (hover ?? 0) > bars.length / 2
                ? { right: width - (left + slot * (hover ?? 0)) + 6 }
                : { left: left + slot * ((hover ?? 0) + 1) + 6 }
            }
          >
            <div className="mb-1 font-medium">
              {formatMonthYear(active.month)}
              <span className="text-faint">
                {" "}
                · {active.slips.map((slip) => KIND[slip.kind]).join(" + ")}
              </span>
            </div>
            <Line label="Bruto" value={brl0(active.net + active.taxes + active.other)} />
            <Line label="INSS e IR" value={brl0(active.taxes)} />
            {active.other > 0 && <Line label="Outros descontos" value={brl0(active.other)} />}
            <Line label="Líquido" value={brl0(active.net)} strong />
          </div>
        )}
      </div>
    </div>
  );
}

const Line = ({ label, value, strong }: { label: string; value: string; strong?: boolean }) => (
  <div className="flex justify-between gap-6">
    <span className="text-soft">{label}</span>
    <span className={strong ? "tab font-medium" : "tab"}>{value}</span>
  </div>
);
