import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet';
import { Link, useNavigate } from 'react-router-dom';
import {
  Loader2, Package, LogOut, Star, Search, X, Pencil, Check,
  ArrowUpDown, ArrowUp, ArrowDown, ArrowRight, AlertTriangle, TrendingUp, TrendingDown,
} from 'lucide-react';
import { toast } from 'sonner';
import { cn } from '@/lib/utils';
import { useAdminAuth } from '@/contexts/AdminAuthContext';
import { adminApiJson, AdminUnauthorizedError } from '@/lib/adminAuth';
import AdminGate from '@/components/AdminGate';
import {
  Table, TableHeader, TableBody, TableHead, TableRow, TableCell,
} from '@/components/ui/table';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel,
} from '@/components/ui/dropdown-menu';
import {
  formatINR,
  formatINRWhole,
  formatOrderDate,
  orderDisplayId,
  orderFlag,
  orderTime,
  isPaidOrder,
  flagMeta,
  ORDER_FLAGS,
  ORDER_STATUS_STYLES,
  ORDER_STATUS_DOTS,
} from '@/lib/orders';

const PAGE_SIZE = 25;
const DAY_MS = 86_400_000;
const ATTENTION = 'attention'; // dashboard filter key; never collides with a flag value

/** Paid (money received) but nobody has picked it up yet. */
const needsAttention = (o) => isPaidOrder(o) && orderFlag(o) === 'new';

const PERIODS = [
  { key: 'all', label: 'All time' },
  { key: 'month', label: 'This month', compare: 'vs same days last month' },
  { key: '30d', label: 'Last 30 days', compare: 'vs previous 30 days' },
];
const PERIOD_BY_KEY = Object.fromEntries(PERIODS.map((p) => [p.key, p]));

/**
 * Current period starts at `start` (open-ended, so orders arriving after load
 * still count); the comparison window is the like-for-like span before it.
 * "This month" compares month-to-date against the same elapsed days of last month.
 */
const periodRange = (key, now = Date.now()) => {
  if (key === 'month') {
    const d = new Date(now);
    const start = new Date(d.getFullYear(), d.getMonth(), 1).getTime();
    const prevStart = new Date(d.getFullYear(), d.getMonth() - 1, 1).getTime();
    return { start, prevStart, prevEnd: Math.min(prevStart + (now - start), start) };
  }
  if (key === '30d') {
    return { start: now - 30 * DAY_MS, prevStart: now - 60 * DAY_MS, prevEnd: now - 30 * DAY_MS };
  }
  return null;
};

/** Dashboard figures for a list of indexed rows; revenue counts paid orders only. */
const summarize = (rows) => {
  const s = {
    count: rows.length, paid: 0, pending: 0, failed: 0,
    revenue: 0, pendingAmount: 0, pieces: 0, attention: 0, flags: {},
  };
  for (const { order: o } of rows) {
    const flag = orderFlag(o);
    s.flags[flag] = (s.flags[flag] || 0) + 1;
    if (isPaidOrder(o)) {
      s.paid += 1;
      s.revenue += Number(o.amount_in_paise) || 0;
      s.pieces += Number(o.total_quantity) || 0;
      if (flag === 'new') s.attention += 1;
    } else if (o.status === 'pending') {
      s.pending += 1;
      s.pendingAmount += Number(o.amount_in_paise) || 0;
    } else {
      s.failed += 1; // failed / cancelled
    }
  }
  return s;
};

const formatCount = (n) => n.toLocaleString('en-IN');

/** Sortable columns; `get` returns the comparable value (number or string). */
const COLUMNS = [
  { key: 'order', label: 'Order', get: (o) => orderDisplayId(o), dir: 'asc' },
  { key: 'product', label: 'Product', get: (o) => o.products?.[0] || '', dir: 'asc' },
  { key: 'created', label: 'Date', get: (o) => o.created || '', dir: 'desc' },
  { key: 'customer', label: 'Customer', get: (o) => o.customer_name || o.customer_email || '', dir: 'asc' },
  { key: 'phone', label: 'Phone', get: (o) => o.customer_phone || '', dir: 'asc' },
  { key: 'city', label: 'City', get: (o) => o.shipping_city || '', dir: 'asc' },
  { key: 'pieces', label: 'Pieces', get: (o) => Number(o.total_quantity) || 0, dir: 'desc', right: true },
  { key: 'status', label: 'Payment', get: (o) => o.status || '', dir: 'asc' },
  { key: 'flag', label: 'Flag', get: (o) => flagMeta(orderFlag(o)).rank, dir: 'asc' },
  { key: 'amount', label: 'Total', get: (o) => Number(o.amount_in_paise) || 0, dir: 'desc', right: true },
];
const COLUMN_BY_KEY = Object.fromEntries(COLUMNS.map((c) => [c.key, c]));

const compare = (a, b) => (
  typeof a === 'number' && typeof b === 'number'
    ? a - b
    : String(a).localeCompare(String(b), undefined, { numeric: true, sensitivity: 'base' })
);

/** Everything a row displays, lower-cased, so search matches every column. */
const searchText = (o) => [
  orderDisplayId(o),
  o.razorpay_order_id,
  ...(o.products || []),
  formatOrderDate(o.created),
  o.customer_name,
  o.customer_email,
  o.customer_phone,
  o.shipping_city,
  o.total_quantity,
  o.status,
  flagMeta(orderFlag(o)).label,
  formatINR(o.amount_in_paise),
].filter((v) => v !== undefined && v !== null && v !== '').join(' ').toLowerCase();

const Pill = ({ label, pill, dot }) => (
  <span
    className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[10px] font-medium uppercase tracking-wider ring-1 ring-inset ${pill}`}
  >
    <span aria-hidden="true" className={`h-1.5 w-1.5 shrink-0 rounded-full ${dot}`} />
    {label}
  </span>
);

/** First product name, "+N more" for multi-product orders; full list on hover. */
const ProductCell = ({ products = [] }) => {
  if (products.length === 0) return <span className="text-muted-foreground">—</span>;
  const [first, ...rest] = products;
  return (
    <div className="max-w-[14rem]" title={products.join('\n')}>
      <p className="truncate text-foreground/90">{first}</p>
      {rest.length > 0 && (
        <p className="text-xs text-muted-foreground">+{rest.length} more</p>
      )}
    </div>
  );
};

const StatusPill = ({ status }) => (
  <Pill
    label={status || '—'}
    pill={`${ORDER_STATUS_STYLES[status] || 'bg-secondary text-muted-foreground'} ring-transparent`}
    dot={ORDER_STATUS_DOTS[status] || 'bg-muted-foreground'}
  />
);

/** Flag pill + edit icon; the icon opens a popup listing every flag. */
const FlagCell = ({ value, saving, onChange }) => {
  const meta = flagMeta(value);
  return (
    <div className="flex items-center gap-1">
      <Pill {...meta} />
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <button
            type="button"
            disabled={saving}
            aria-label={`Change flag (currently ${meta.label})`}
            className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:bg-[hsl(var(--gold)/0.12)] hover:text-gold focus:outline-none focus-visible:ring-2 focus-visible:ring-[hsl(var(--gold))] disabled:cursor-wait disabled:opacity-60 transition-colors"
          >
            {saving
              ? <Loader2 className="h-3.5 w-3.5 animate-spin" />
              : <Pencil className="h-3.5 w-3.5" />}
          </button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="w-48 rounded-xl border-border bg-white p-1.5">
          <DropdownMenuLabel className="px-2 pb-1.5 pt-1 text-[10px] font-medium uppercase tracking-[0.25em] text-gold">
            Set flag
          </DropdownMenuLabel>
          {ORDER_FLAGS.map((f) => (
            <DropdownMenuItem
              key={f.value}
              onSelect={() => onChange(f.value)}
              className="cursor-pointer justify-between rounded-lg px-2 py-1.5 focus:bg-[hsl(var(--background))]"
            >
              <Pill {...f} />
              {f.value === value && <Check className="text-primary" />}
            </DropdownMenuItem>
          ))}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
};

const SortHeader = ({ col, sort, onSort }) => {
  const active = sort.key === col.key;
  const Icon = !active ? ArrowUpDown : sort.dir === 'asc' ? ArrowUp : ArrowDown;
  return (
    <TableHead
      aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}
      className={`h-11 px-3 whitespace-nowrap ${col.right ? 'text-right' : ''}`}
    >
      <button
        type="button"
        onClick={() => onSort(col.key)}
        className={`inline-flex items-center gap-1.5 text-[11px] uppercase tracking-[0.15em] hover:text-primary transition-colors ${
          active ? 'text-primary' : 'text-muted-foreground'
        }`}
      >
        {col.label}
        <Icon className={`h-3.5 w-3.5 ${active ? 'text-gold' : 'opacity-40'}`} />
      </button>
    </TableHead>
  );
};

const pagerBtn =
  'text-sm px-4 py-2 rounded-full border border-border disabled:opacity-40 hover:border-gold transition-colors';

const cardBase = 'rounded-2xl border border-border bg-white p-5 md:p-6';
const cardLabel = 'text-[10px] uppercase tracking-[0.25em]';
const cardValue = 'mt-3 font-display text-3xl md:text-4xl leading-none tabular-nums';

const Dot = ({ className }) => (
  <span aria-hidden="true" className={cn('inline-block h-1.5 w-1.5 shrink-0 rounded-full', className)} />
);

/** Percentage change vs the comparison window; hidden for "All time". */
const Delta = ({ cur, prev, label }) => {
  if (prev === undefined) return null;
  if (prev === 0) {
    return cur > 0 ? <span className="font-medium text-emerald-700">New this period</span> : null;
  }
  const pct = Math.round(((cur - prev) / prev) * 100);
  if (pct === 0) return <span>No change {label}</span>;
  const up = pct > 0;
  const Icon = up ? TrendingUp : TrendingDown;
  return (
    <span className={cn('inline-flex items-center gap-1 font-medium', up ? 'text-emerald-700' : 'text-rose-700')}>
      <Icon className="h-3.5 w-3.5" />
      {Math.abs(pct)}% {label}
    </span>
  );
};

const StatCard = ({ label, value, tone = 'text-primary', labelTone = 'text-gold', children }) => (
  <div className={cardBase}>
    <p className={cn(cardLabel, labelTone)}>{label}</p>
    <p className={cn(cardValue, tone)}>{value}</p>
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
      {children}
    </div>
  </div>
);

const PeriodToggle = ({ value, onChange }) => (
  <div role="group" aria-label="Period" className="inline-flex rounded-full border border-border bg-white p-1">
    {PERIODS.map((p) => (
      <button
        key={p.key}
        type="button"
        aria-pressed={value === p.key}
        onClick={() => onChange(p.key)}
        className={cn(
          'rounded-full px-4 py-1.5 text-xs transition-colors',
          value === p.key ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-primary',
        )}
      >
        {p.label}
      </button>
    ))}
  </div>
);

const ATTENTION_PILL = { label: 'Needs attention', pill: 'bg-amber-50 text-amber-800 ring-amber-200', dot: 'bg-amber-500' };

const Dashboard = ({ stats, prevStats, period, onPeriod, filter, onFilter }) => {
  const compare = PERIOD_BY_KEY[period].compare;
  const attentionActive = filter === ATTENTION;
  return (
    <div className="mb-8 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className={cn(cardLabel, 'text-muted-foreground')}>Overview</p>
        <PeriodToggle value={period} onChange={onPeriod} />
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
        <StatCard
          label="Paid revenue"
          value={formatINRWhole(stats.revenue)}
          tone="text-emerald-700"
          labelTone="text-emerald-700/80"
        >
          <span className="inline-flex items-center gap-1.5">
            <Dot className={ORDER_STATUS_DOTS.paid} />
            {formatCount(stats.paid)} paid orders
          </span>
          <Delta cur={stats.revenue} prev={prevStats?.revenue} label={compare} />
        </StatCard>
        <StatCard
          label="Pending amount"
          value={formatINRWhole(stats.pendingAmount)}
          tone="text-amber-700"
          labelTone="text-amber-700/80"
        >
          <span className="inline-flex items-center gap-1.5">
            <Dot className={ORDER_STATUS_DOTS.pending} />
            {formatCount(stats.pending)} pending orders
          </span>
          <span>not paid yet · not in revenue</span>
        </StatCard>
        <StatCard label="Orders" value={formatCount(stats.count)}>
          <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700">
            <Dot className={ORDER_STATUS_DOTS.paid} />{formatCount(stats.paid)} paid
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-amber-700">
            <Dot className={ORDER_STATUS_DOTS.pending} />{formatCount(stats.pending)} pending
          </span>
          <span className="inline-flex items-center gap-1.5 font-medium text-rose-700">
            <Dot className={ORDER_STATUS_DOTS.failed} />{formatCount(stats.failed)} failed
          </span>
          <Delta cur={stats.count} prev={prevStats?.count} label={compare} />
        </StatCard>
        <StatCard label="Pieces sold" value={formatCount(stats.pieces)}>
          <span>in paid orders</span>
        </StatCard>
        <StatCard label="Avg order" value={stats.paid ? formatINRWhole(stats.revenue / stats.paid) : '—'}>
          <span>per paid order</span>
        </StatCard>
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
        <button
          type="button"
          aria-pressed={attentionActive}
          onClick={() => onFilter(ATTENTION)}
          className={cn(
            cardBase,
            'w-full text-left border-amber-200 bg-amber-50/70 hover:border-amber-300 transition-colors',
            'focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400',
            attentionActive && 'ring-2 ring-amber-400',
          )}
        >
          <p className={cn(cardLabel, 'flex items-center gap-1.5 text-amber-700')}>
            <AlertTriangle className="h-3.5 w-3.5" /> Needs attention
          </p>
          <p className={cn(cardValue, 'text-amber-800')}>{formatCount(stats.attention)}</p>
          <p className="mt-3 text-xs text-amber-800/80">Paid but still flagged New</p>
          <span className="mt-3 inline-flex items-center gap-1 text-xs font-medium text-amber-800">
            {attentionActive ? 'Showing these · click to clear' : 'View these'}
            {!attentionActive && <ArrowRight className="h-3.5 w-3.5" />}
          </span>
        </button>

        <div className={cn(cardBase, 'lg:col-span-2')}>
          <p className={cn(cardLabel, 'text-gold')}>Flags</p>
          <div className="mt-4 flex flex-wrap gap-2">
            {ORDER_FLAGS.map((f) => {
              const active = filter === f.value;
              return (
                <button
                  key={f.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onFilter(f.value)}
                  className={cn(
                    'inline-flex items-center gap-2 rounded-full px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition',
                    'hover:shadow-sm focus:outline-none focus-visible:ring-2',
                    f.pill,
                    active && 'ring-2 ring-current',
                    filter && !active && 'opacity-50 hover:opacity-100',
                  )}
                >
                  <Dot className={f.dot} />
                  {f.label}
                  <span className="tabular-nums font-semibold">{formatCount(stats.flags[f.value] || 0)}</span>
                </button>
              );
            })}
          </div>
          <p className="mt-4 text-xs text-muted-foreground">Click a flag to filter the table; click it again to clear.</p>
        </div>
      </div>
    </div>
  );
};

const AdminOrdersPage = () => {
  const { session, logout } = useAdminAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [savingIds, setSavingIds] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState({ key: 'created', dir: 'desc' });
  const [period, setPeriod] = useState('all');
  // Reference "now" for period windows; refreshed on period click and on
  // reload so a tab left open overnight / across a month never goes stale.
  const [periodNow, setPeriodNow] = useState(Date.now);
  const [filter, setFilter] = useState(null); // ATTENTION | flag value | null
  const [page, setPage] = useState(1);
  const loadSeq = useRef(0);

  const onUnauthorized = useCallback(() => {
    logout();
    window.location.assign('/admin/login');
  }, [logout]);

  const load = useCallback(async () => {
    if (!session) return;
    const seq = ++loadSeq.current;
    setLoading(true);
    setLoadError('');
    try {
      const data = await adminApiJson(session, '/admin/orders', {}, onUnauthorized);
      if (seq === loadSeq.current) {
        setOrders(data.items || []);
        setPeriodNow(Date.now());
      }
    } catch (err) {
      if (seq !== loadSeq.current || err instanceof AdminUnauthorizedError) return;
      const msg = err?.message || 'Could not load orders.';
      setLoadError(msg);
      toast.error(msg);
      setOrders([]);
    } finally {
      if (seq === loadSeq.current) setLoading(false);
    }
  }, [session, onUnauthorized]);

  useEffect(() => {
    load();
  }, [load]);

  // Optimistic update; the row's edit button is disabled until the save
  // settles, so requests for one order can never reach the server out of order.
  const handleFlagChange = useCallback(async (order, flag) => {
    const previous = orderFlag(order);
    if (flag === previous) return;
    const setRow = (patch) =>
      setOrders((prev) => prev.map((o) => (o.id === order.id ? { ...o, ...patch } : o)));
    const markSaving = (saving) =>
      setSavingIds((prev) => {
        const next = new Set(prev);
        if (saving) next.add(order.id); else next.delete(order.id);
        return next;
      });

    setRow({ flag });
    markSaving(true);
    try {
      await adminApiJson(
        session,
        `/admin/orders/${order.id}`,
        {
          method: 'PATCH',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ flag }),
        },
        onUnauthorized,
      );
    } catch (err) {
      if (err instanceof AdminUnauthorizedError) return;
      setRow({ flag: previous });
      toast.error(err?.message || 'Could not update flag.');
    } finally {
      markSaving(false);
    }
  }, [session, onUnauthorized]);

  // Pipeline: index once per data change -> split by period -> dashboard
  // figures (period only, so typing in search never moves the cards) ->
  // table rows (period + card filter + search + sort).
  const indexed = useMemo(
    () => orders.map((o) => ({ order: o, text: searchText(o), time: orderTime(o) })),
    [orders],
  );

  const { current, previous } = useMemo(() => {
    const range = periodRange(period, periodNow);
    if (!range) return { current: indexed, previous: null };
    const cur = [];
    const prev = [];
    for (const row of indexed) {
      if (row.time >= range.start) cur.push(row);
      else if (row.time >= range.prevStart && row.time < range.prevEnd) prev.push(row);
    }
    return { current: cur, previous: prev };
  }, [indexed, period, periodNow]);

  const stats = useMemo(() => summarize(current), [current]);
  const prevStats = useMemo(() => (previous ? summarize(previous) : null), [previous]);

  const visible = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const col = COLUMN_BY_KEY[sort.key];
    const sign = sort.dir === 'asc' ? 1 : -1;
    const matchesFilter = !filter
      ? () => true
      : filter === ATTENTION
        ? (o) => needsAttention(o)
        : (o) => orderFlag(o) === filter;
    return current
      .filter(({ order, text }) => matchesFilter(order) && terms.every((t) => text.includes(t)))
      .map(({ order }) => order)
      .sort((a, b) => sign * compare(col.get(a), col.get(b)));
  }, [current, filter, query, sort]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const rows = visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const handleSort = (key) => {
    setSort((prev) => (
      prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: COLUMN_BY_KEY[key].dir }
    ));
    setPage(1);
  };

  const handleSearch = (value) => {
    setQuery(value);
    setPage(1);
  };

  const handlePeriod = (key) => {
    setPeriod(key);
    setPeriodNow(Date.now());
    setPage(1);
  };

  /** Clicking the active card clears it; `null` clears explicitly. */
  const handleFilter = (value) => {
    setFilter((prev) => (value === null || prev === value ? null : value));
    setPage(1);
  };

  const clearAll = () => {
    setQuery('');
    setFilter(null);
    setPage(1);
  };

  // Whole row opens the order, except clicks on its own controls, clicks that
  // bubble from the portaled flag popup, and text selections. Ctrl/Cmd-click
  // opens a new tab, matching the order-number link.
  const openRow = (e, id) => {
    if (!e.currentTarget.contains(e.target)) return;
    if (e.target.closest('a, button')) return;
    if (window.getSelection()?.toString()) return;
    const path = `/admin/orders/${id}`;
    if (e.ctrlKey || e.metaKey) {
      window.open(path, '_blank', 'noopener');
      return;
    }
    navigate(path);
  };

  const handleLogout = () => {
    logout();
    window.location.assign('/admin/login');
  };

  let content;
  if (loading) {
    content = (
      <div className="flex justify-center py-12">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  } else if (loadError) {
    content = (
      <div className="text-center py-12">
        <p className="text-destructive text-sm mb-4">{loadError}</p>
        <button type="button" onClick={load} className={pagerBtn}>Try again</button>
      </div>
    );
  } else if (orders.length === 0) {
    content = (
      <div className="text-center py-12">
        <Package className="h-10 w-10 text-muted-foreground mx-auto mb-4" strokeWidth={1.25} />
        <p className="font-display text-xl text-primary">No orders yet</p>
      </div>
    );
  } else {
    content = (
      <>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
          <div className="relative w-full sm:max-w-sm">
            <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
            <input
              type="search"
              value={query}
              onChange={(e) => handleSearch(e.target.value)}
              placeholder="Search order, product, customer, phone, city, status, flag…"
              aria-label="Search orders"
              className="w-full rounded-full border border-border bg-[hsl(var(--background))] py-2.5 pl-10 pr-10 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:border-gold transition-colors [&::-webkit-search-cancel-button]:hidden"
            />
            {query && (
              <button
                type="button"
                onClick={() => handleSearch('')}
                aria-label="Clear search"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:text-primary transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-3">
            {filter && (
              <button
                type="button"
                onClick={() => handleFilter(null)}
                aria-label="Clear filter"
                className="inline-flex items-center gap-2 rounded-full py-1 pl-3 pr-2 text-xs text-muted-foreground border border-border hover:border-gold transition-colors"
              >
                Filtered:
                <Pill {...(filter === ATTENTION ? ATTENTION_PILL : flagMeta(filter))} />
                <X className="h-3.5 w-3.5" />
              </button>
            )}
            <p className="text-xs text-muted-foreground">
              {visible.length === current.length
                ? `${formatCount(current.length)} orders`
                : `${formatCount(visible.length)} of ${formatCount(current.length)} orders`}
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-border">
          <Table className="min-w-[1120px]">
            <TableHeader>
              <TableRow className="border-border hover:bg-transparent">
                {COLUMNS.map((col) => (
                  <SortHeader key={col.key} col={col} sort={sort} onSort={handleSort} />
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={COLUMNS.length} className="py-12 text-center text-sm text-muted-foreground">
                    {query.trim() || filter ? (
                      <>
                        No orders match the current search or filter.{' '}
                        <button type="button" onClick={clearAll} className="underline hover:text-primary">
                          Clear all
                        </button>
                      </>
                    ) : 'No orders in this period.'}
                  </TableCell>
                </TableRow>
              ) : rows.map((o) => (
                <TableRow
                  key={o.id}
                  onClick={(e) => openRow(e, o.id)}
                  className="cursor-pointer border-border hover:bg-[hsl(var(--background))]"
                >
                  <TableCell className="px-3 py-3.5 whitespace-nowrap">
                    <Link
                      to={`/admin/orders/${o.id}`}
                      className="font-medium text-primary hover:text-gold transition-colors"
                    >
                      {orderDisplayId(o)}
                    </Link>
                  </TableCell>
                  <TableCell className="px-3 py-3.5">
                    <ProductCell products={o.products} />
                  </TableCell>
                  <TableCell className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">
                    {formatOrderDate(o.created)}
                  </TableCell>
                  <TableCell className="px-3 py-3.5">
                    {/* max-width on a block, not the <td>: auto table layout ignores it on cells */}
                    <div className="max-w-[16rem]" title={[o.customer_name, o.customer_email].filter(Boolean).join(' · ')}>
                      <p className="truncate text-primary">{o.customer_name || '—'}</p>
                      {o.customer_email && (
                        <p className="truncate text-xs text-muted-foreground">{o.customer_email}</p>
                      )}
                    </div>
                  </TableCell>
                  <TableCell className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">
                    {o.customer_phone || '—'}
                  </TableCell>
                  <TableCell className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">
                    {o.shipping_city || '—'}
                  </TableCell>
                  <TableCell className="px-3 py-3.5 text-right tabular-nums text-muted-foreground">
                    {o.total_quantity || 0}
                  </TableCell>
                  <TableCell className="px-3 py-3.5">
                    <StatusPill status={o.status} />
                  </TableCell>
                  <TableCell className="px-3 py-3.5">
                    <FlagCell
                      value={orderFlag(o)}
                      saving={savingIds.has(o.id)}
                      onChange={(flag) => handleFlagChange(o, flag)}
                    />
                  </TableCell>
                  <TableCell className="px-3 py-3.5 text-right whitespace-nowrap font-display text-base text-primary">
                    {formatINR(o.amount_in_paise)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>

        {pageCount > 1 && (
          <div className="flex items-center justify-center gap-4 mt-6">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => setPage(currentPage - 1)}
              className={pagerBtn}
            >
              Previous
            </button>
            <span className="text-sm text-muted-foreground">
              Page {currentPage} of {pageCount}
            </span>
            <button
              type="button"
              disabled={currentPage >= pageCount}
              onClick={() => setPage(currentPage + 1)}
              className={pagerBtn}
            >
              Next
            </button>
          </div>
        )}
      </>
    );
  }

  return (
    <AdminGate>
      <Helmet>
        <title>Orders — Admin</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <section className="pt-32 md:pt-40 pb-20 bg-[hsl(var(--background))]">
        <div className="mx-auto max-w-[90rem] px-6">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
            <div>
              <span className="text-gold tracking-[0.35em] uppercase text-xs block">Administration</span>
              <h1 className="font-display text-primary text-4xl md:text-5xl mt-4">All Orders</h1>
            </div>
            <div className="flex flex-wrap items-center gap-3">
              <Link
                to="/admin/reviews"
                className="inline-flex items-center gap-2 text-sm px-4 py-2 rounded-full border border-border hover:border-gold transition-colors"
              >
                <Star className="h-4 w-4" /> Review moderation
              </Link>
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-2 text-sm px-4 py-2 rounded-full text-destructive border border-destructive/30 hover:bg-destructive/10 transition-colors"
              >
                <LogOut className="h-4 w-4" /> Log out
              </button>
            </div>
          </div>

          {!loading && !loadError && orders.length > 0 && (
            <Dashboard
              stats={stats}
              prevStats={prevStats}
              period={period}
              onPeriod={handlePeriod}
              filter={filter}
              onFilter={handleFilter}
            />
          )}

          <div className="bg-white border border-border rounded-2xl p-6 md:p-8">
            {content}
          </div>
        </div>
      </section>
    </AdminGate>
  );
};

export default AdminOrdersPage;
