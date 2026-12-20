import { CalendarDays, ChevronLeft, ChevronRight, X } from "lucide-react";
import { Popover } from "radix-ui";
import { useState, type KeyboardEvent, type ReactNode } from "react";
import {
  addDays,
  addMonths,
  daysInMonth,
  formatDate,
  formatDay,
  formatMonthLong,
  formatMonthYear,
  MONTHS_SHORT,
  monthOf,
} from "@core/dates.ts";
import { cx } from "./kit.tsx";

/**
 * Date pickers in Portuguese, built on a popover so they look the same in every browser.
 * Weeks start on Sunday, as Brazilian calendars do. Arrow keys move by day, Page Up and Page Down
 * by month, and Enter picks.
 */

const TRIGGER =
  "flex h-10 w-full items-center gap-2 rounded-lg border border-line-strong/70 bg-bg px-3 text-left text-ink outline-none hover:bg-sunken focus-visible:border-jade data-[state=open]:border-jade max-md:h-11";
const SURFACE =
  "z-50 animate-pop rounded-xl border bg-raised p-3 shadow-(--shadow) outline-none max-md:max-w-[calc(100vw-16px)]";
const WEEK = ["D", "S", "T", "Q", "Q", "S", "S"];

const clampDay = (date: string, min?: string, max?: string) =>
  min && date < min ? min : max && date > max ? max : date;

interface CalendarProps {
  month: string;
  onMonth: (month: string) => void;
  /** Day that has keyboard focus. */
  focus: string;
  onFocus: (date: string) => void;
  onPick: (date: string) => void;
  today: string;
  min?: string;
  max?: string;
  selected: (date: string) => "one" | "edge" | "inside" | null;
  onHover?: (date: string | null) => void;
}

function Calendar(props: CalendarProps) {
  const { month, onMonth, focus, onFocus, onPick, today, min, max, selected } = props;
  const [picking, setPicking] = useState(false);
  const start = new Date(`${month}-01T00:00:00Z`).getUTCDay();
  const days = daysInMonth(month);
  const out = (date: string) => Boolean((min && date < min) || (max && date > max));

  function move(event: KeyboardEvent) {
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -7,
      ArrowDown: 7,
    };
    let next: string | null = null;
    if (event.key in steps) next = addDays(focus, steps[event.key] as number);
    else if (event.key === "PageUp" || event.key === "PageDown") {
      const target = addMonths(monthOf(focus), event.key === "PageUp" ? -1 : 1);
      next = `${target}-${String(Math.min(Number(focus.slice(8)), daysInMonth(target))).padStart(2, "0")}`;
    } else if (event.key === "Home") next = `${month}-01`;
    else if (event.key === "End") next = `${month}-${String(days).padStart(2, "0")}`;
    if (!next) return;
    event.preventDefault();
    next = clampDay(next, min, max);
    onFocus(next);
    if (monthOf(next) !== month) onMonth(monthOf(next));
    requestAnimationFrame(() =>
      document.querySelector<HTMLButtonElement>(`[data-day="${next}"]`)?.focus(),
    );
  }

  return (
    <div className="w-[272px] max-w-full">
      <div className="mb-2 flex items-center gap-1">
        <button
          type="button"
          aria-label="Mês anterior"
          onClick={() => onMonth(addMonths(month, picking ? -12 : -1))}
          className="grid size-8 place-items-center rounded-lg text-soft hover:bg-sunken hover:text-ink"
        >
          <ChevronLeft className="size-4" />
        </button>
        <button
          type="button"
          onClick={() => setPicking((open) => !open)}
          aria-label={picking ? "Voltar aos dias" : "Escolher outro mês"}
          className="h-8 flex-1 rounded-lg text-sm font-medium hover:bg-sunken"
        >
          {picking ? month.slice(0, 4) : formatMonthLong(month)}
        </button>
        <button
          type="button"
          aria-label="Próximo mês"
          onClick={() => onMonth(addMonths(month, picking ? 12 : 1))}
          className="grid size-8 place-items-center rounded-lg text-soft hover:bg-sunken hover:text-ink"
        >
          <ChevronRight className="size-4" />
        </button>
      </div>
      {picking ? (
        <MonthGrid
          year={month.slice(0, 4)}
          value={month}
          today={today}
          min={min && monthOf(min)}
          max={max && monthOf(max)}
          onPick={(next) => {
            onMonth(next);
            onFocus(clampDay(`${next}-01`, min, max));
            setPicking(false);
          }}
        />
      ) : (
        <div
          role="grid"
          tabIndex={-1}
          aria-label={formatMonthLong(month)}
          className="grid grid-cols-7 gap-0.5"
          onKeyDown={move}
          onMouseLeave={() => props.onHover?.(null)}
        >
          {WEEK.map((name, index) => (
            // eslint-disable-next-line react/no-array-index-key
            <div key={index} role="columnheader" className="pb-1 text-center text-2xs text-faint">
              {name}
            </div>
          ))}
          {Array.from({ length: start }, (_, index) => (
            <div key={`pad-${index}`} />
          ))}
          {Array.from({ length: days }, (_, index) => {
            const date = `${month}-${String(index + 1).padStart(2, "0")}`;
            const state = selected(date);
            const disabled = out(date);
            return (
              <button
                key={date}
                type="button"
                role="gridcell"
                data-day={date}
                tabIndex={date === focus ? 0 : -1}
                disabled={disabled}
                aria-selected={state === "one" || state === "edge"}
                aria-label={formatDate(date)}
                onClick={() => onPick(date)}
                onMouseEnter={() => props.onHover?.(date)}
                onFocus={() => onFocus(date)}
                className={cx(
                  "tab grid h-9 place-items-center rounded-lg text-13 outline-none focus-visible:ring-2 focus-visible:ring-jade/60 disabled:text-faint/50",
                  state === "one" || state === "edge"
                    ? "bg-jade font-medium text-on-jade"
                    : state === "inside"
                      ? "rounded-none bg-jade-wash text-jade-ink"
                      : "hover:bg-sunken",
                  date === today && !state && "font-semibold text-jade-ink",
                )}
              >
                {index + 1}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MonthGrid({
  year,
  value,
  today,
  min,
  max,
  onPick,
}: {
  year: string;
  value: string | null;
  today: string;
  min?: string;
  max?: string;
  onPick: (month: string) => void;
}) {
  return (
    <div className="grid grid-cols-3 gap-1.5">
      {MONTHS_SHORT.map((name, index) => {
        const month = `${year}-${String(index + 1).padStart(2, "0")}`;
        const disabled = Boolean((min && month < min) || (max && month > max));
        return (
          <button
            key={month}
            type="button"
            disabled={disabled}
            aria-pressed={month === value}
            onClick={() => onPick(month)}
            className={cx(
              "h-10 rounded-lg text-13 capitalize outline-none focus-visible:ring-2 focus-visible:ring-jade/60 disabled:text-faint/50",
              month === value ? "bg-jade font-medium text-on-jade" : "hover:bg-sunken",
              month === monthOf(today) && month !== value && "font-semibold text-jade-ink",
            )}
          >
            {name}
          </button>
        );
      })}
    </div>
  );
}

function Trigger({
  id,
  label,
  placeholder,
  onClear,
  className,
}: {
  id?: string;
  label: string | null;
  placeholder: string;
  onClear?: () => void;
  className?: string;
}) {
  return (
    <div className={cx("relative", className)}>
      <Popover.Trigger id={id} className={TRIGGER}>
        <CalendarDays className="size-4 shrink-0 text-faint" />
        <span className={cx("tab flex-1 truncate", !label && "text-faint")}>
          {label ?? placeholder}
        </span>
      </Popover.Trigger>
      {label && onClear && (
        <button
          type="button"
          aria-label="Limpar data"
          onClick={onClear}
          className="absolute top-1/2 right-1.5 grid size-7 -translate-y-1/2 place-items-center rounded-md text-faint hover:bg-sunken hover:text-ink"
        >
          <X className="size-3.5" />
        </button>
      )}
    </div>
  );
}

function Footer({ children }: { children: ReactNode }) {
  return (
    <div className="mt-3 flex items-center justify-between gap-2 border-t pt-3">{children}</div>
  );
}

const LINK = "rounded-md px-2 py-1 text-13 text-jade-ink hover:bg-jade-wash";

/** One day. Null means no date, which `allowClear` lets you go back to. */
export function DatePicker({
  id,
  value,
  onChange,
  today,
  min,
  max,
  placeholder = "Escolher data",
  allowClear = false,
  className,
}: {
  id?: string;
  value: string | null;
  onChange: (date: string | null) => void;
  today: string;
  min?: string;
  max?: string;
  placeholder?: string;
  allowClear?: boolean;
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(monthOf(value ?? today));
  const [focus, setFocus] = useState(value ?? clampDay(today, min, max));
  const show = (next: boolean) => {
    if (next) {
      setMonth(monthOf(value ?? clampDay(today, min, max)));
      setFocus(value ?? clampDay(today, min, max));
    }
    setOpen(next);
  };
  const pick = (date: string) => {
    onChange(date);
    setOpen(false);
  };
  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Trigger
        id={id}
        className={className}
        label={value ? formatDate(value) : null}
        placeholder={placeholder}
        onClear={allowClear ? () => onChange(null) : undefined}
      />
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className={SURFACE}
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            document.querySelector<HTMLButtonElement>(`[data-day="${focus}"]`)?.focus();
          }}
        >
          <Calendar
            month={month}
            onMonth={setMonth}
            focus={focus}
            onFocus={setFocus}
            onPick={pick}
            today={today}
            min={min}
            max={max}
            selected={(date) => (date === value ? "one" : null)}
          />
          <Footer>
            <button
              type="button"
              className={LINK}
              disabled={Boolean((min && today < min) || (max && today > max))}
              onClick={() => pick(today)}
            >
              Hoje
            </button>
            {allowClear && value && (
              <button
                type="button"
                className="rounded-md px-2 py-1 text-13 text-soft hover:bg-sunken"
                onClick={() => {
                  onChange(null);
                  setOpen(false);
                }}
              >
                Sem data
              </button>
            )}
          </Footer>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

/** One month, as YYYY-MM. */
export function MonthPicker({
  id,
  value,
  onChange,
  today,
  min,
  max,
  placeholder = "Escolher mês",
  className,
  compact = false,
}: {
  id?: string;
  value: string | null;
  onChange: (month: string) => void;
  today: string;
  min?: string;
  max?: string;
  placeholder?: string;
  className?: string;
  /** A small inline button instead of a full-width field. */
  compact?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [year, setYear] = useState((value ?? today).slice(0, 4));
  const label = value ? formatMonthYear(value) : null;
  return (
    <Popover.Root
      open={open}
      onOpenChange={(next) => {
        if (next) setYear((value ?? today).slice(0, 4));
        setOpen(next);
      }}
    >
      {compact ? (
        <Popover.Trigger
          id={id}
          className={cx(
            "flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-sm font-medium hover:bg-sunken data-[state=open]:bg-sunken",
            className,
          )}
        >
          <CalendarDays className="size-3.5 text-faint" />
          <span className="tab">{value ? formatMonthLong(value) : placeholder}</span>
        </Popover.Trigger>
      ) : (
        <Trigger id={id} className={className} label={label} placeholder={placeholder} />
      )}
      <Popover.Portal>
        <Popover.Content align="start" sideOffset={6} collisionPadding={8} className={SURFACE}>
          <div className="w-[240px]">
            <div className="mb-2 flex items-center gap-1">
              <button
                type="button"
                aria-label="Ano anterior"
                disabled={Boolean(min && `${Number(year) - 1}-12` < min)}
                onClick={() => setYear(String(Number(year) - 1))}
                className="grid size-8 place-items-center rounded-lg text-soft hover:bg-sunken hover:text-ink disabled:opacity-30"
              >
                <ChevronLeft className="size-4" />
              </button>
              <div className="tab flex-1 text-center text-sm font-medium">{year}</div>
              <button
                type="button"
                aria-label="Próximo ano"
                disabled={Boolean(max && `${Number(year) + 1}-01` > max)}
                onClick={() => setYear(String(Number(year) + 1))}
                className="grid size-8 place-items-center rounded-lg text-soft hover:bg-sunken hover:text-ink disabled:opacity-30"
              >
                <ChevronRight className="size-4" />
              </button>
            </div>
            <MonthGrid
              year={year}
              value={value}
              today={today}
              min={min}
              max={max}
              onPick={(month) => {
                onChange(month);
                setOpen(false);
              }}
            />
            <Footer>
              <button
                type="button"
                className={LINK}
                disabled={Boolean((min && monthOf(today) < min) || (max && monthOf(today) > max))}
                onClick={() => {
                  onChange(monthOf(today));
                  setOpen(false);
                }}
              >
                Este mês
              </button>
            </Footer>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}

export interface Range {
  from: string | null;
  to: string | null;
}

export function rangePresets(today: string): { label: string; range: Range }[] {
  const month = monthOf(today);
  const last = addMonths(month, -1);
  return [
    { label: "Este mês", range: { from: `${month}-01`, to: today } },
    {
      label: "Mês passado",
      range: { from: `${last}-01`, to: `${last}-${String(daysInMonth(last)).padStart(2, "0")}` },
    },
    { label: "Últimos 30 dias", range: { from: addDays(today, -29), to: today } },
    { label: "Últimos 90 dias", range: { from: addDays(today, -89), to: today } },
    { label: "Este ano", range: { from: `${today.slice(0, 4)}-01-01`, to: today } },
    { label: "Últimos 12 meses", range: { from: addDays(today, -364), to: today } },
    { label: "Tudo", range: { from: null, to: null } },
  ];
}

export function rangeLabel(range: Range, today: string): string | null {
  const preset = rangePresets(today).find(
    (item) => item.range.from === range.from && item.range.to === range.to,
  );
  if (preset) return range.from || range.to ? preset.label : null;
  if (range.from && range.to) {
    const sameYear = range.from.slice(0, 4) === range.to.slice(0, 4);
    const left = sameYear ? formatDay(range.from) : formatDate(range.from);
    return `${left} – ${formatDate(range.to)}`;
  }
  if (range.from) return `Desde ${formatDate(range.from)}`;
  if (range.to) return `Até ${formatDate(range.to)}`;
  return null;
}

/** A start and end day, with shortcuts for the usual periods. Either end can stay open. */
export function DateRangePicker({
  value,
  onChange,
  today,
  min,
  className,
  placeholder = "Qualquer data",
}: {
  value: Range;
  onChange: (range: Range) => void;
  today: string;
  min?: string;
  className?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<Range>(value);
  const [hover, setHover] = useState<string | null>(null);
  const [month, setMonth] = useState(monthOf(value.to ?? today));
  const [focus, setFocus] = useState(value.to ?? today);

  const show = (next: boolean) => {
    if (next) {
      setDraft(value);
      setMonth(monthOf(value.from ?? value.to ?? today));
      setFocus(value.from ?? today);
    }
    setOpen(next);
  };
  const commit = (range: Range) => {
    onChange(range);
    setOpen(false);
  };
  // While choosing the end, the range follows the pointer.
  const end = draft.from && !draft.to ? hover : draft.to;
  const [low, high] = draft.from && end && end < draft.from ? [end, draft.from] : [draft.from, end];
  const selected = (date: string) => {
    if (date === low || date === high) return low && high && low !== high ? "edge" : "one";
    if (low && high && date > low && date < high) return "inside";
    return null;
  };
  const pick = (date: string) => {
    if (!draft.from || draft.to) {
      setDraft({ from: date, to: null });
      return;
    }
    const [from, to] = date < draft.from ? [date, draft.from] : [draft.from, date];
    commit({ from, to });
  };
  const label = rangeLabel(value, today);

  return (
    <Popover.Root open={open} onOpenChange={show}>
      <Trigger
        className={className}
        label={label}
        placeholder={placeholder}
        onClear={() => onChange({ from: null, to: null })}
      />
      <Popover.Portal>
        <Popover.Content
          align="start"
          sideOffset={6}
          collisionPadding={8}
          className={cx(SURFACE, "flex gap-3 max-sm:flex-col")}
        >
          <div className="flex shrink-0 flex-col gap-0.5 sm:w-36 sm:border-r sm:pr-3 max-sm:flex-row max-sm:flex-wrap">
            {rangePresets(today).map((preset) => {
              const active = preset.range.from === value.from && preset.range.to === value.to;
              return (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => commit(preset.range)}
                  className={cx(
                    "rounded-lg px-2.5 py-1.5 text-left text-13 hover:bg-sunken",
                    active ? "bg-jade-wash font-medium text-jade-ink" : "text-soft",
                  )}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <div>
            <Calendar
              month={month}
              onMonth={setMonth}
              focus={focus}
              onFocus={setFocus}
              onPick={pick}
              today={today}
              min={min}
              max={today}
              selected={selected}
              onHover={setHover}
            />
            <Footer>
              <span className="text-13 text-faint">
                {draft.from && !draft.to ? "Agora escolha o fim" : "Escolha o início"}
              </span>
              {draft.from && !draft.to && (
                <button
                  type="button"
                  className={LINK}
                  onClick={() => commit({ from: draft.from, to: draft.from })}
                >
                  Só este dia
                </button>
              )}
            </Footer>
          </div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
