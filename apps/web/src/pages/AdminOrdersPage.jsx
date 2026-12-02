import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import {
  Loader2, Package, LogOut, Star, Search, X, Pencil, Check,
  ArrowUpDown, ArrowUp, ArrowDown, ArrowRight, AlertTriangle, TrendingUp, TrendingDown,
  FileText, Mail, MessageCircle, ChevronDown, ShoppingBag, ExternalLink, ImageOff, RefreshCw,
} from 'lucide-react';
import { getCustomerWhatsAppUrl } from '@/lib/site';
import { getAllStoreProducts, clearStoreProductsCache } from '@/hooks/useStoreCategoryProducts';
import { getVariantDimensions, formatDimensions, formatWeight } from '@/lib/productShipping';
import {
  Sheet, SheetContent, SheetHeader, SheetTitle, SheetDescription,
} from '@/components/ui/sheet';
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
  QUOTE_FLAGS,
  quoteFlag,
  quoteFlagMeta,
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

/** Flag pill + edit icon; the icon opens a popup listing every flag of `flags`. */
const FlagCell = ({ value, saving, onChange, flags = ORDER_FLAGS, getMeta = flagMeta }) => {
  const meta = getMeta(value);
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
          {flags.map((f) => (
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

const SearchBox = ({ value, onChange, placeholder, label }) => (
  <div className="relative w-full sm:max-w-sm">
    <Search className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
    <input
      type="search"
      value={value}
      onChange={(e) => onChange(e.target.value)}
      placeholder={placeholder}
      aria-label={label}
      className="w-full rounded-full border border-border bg-[hsl(var(--background))] py-2.5 pl-10 pr-10 text-sm text-foreground placeholder:text-muted-foreground/70 focus:outline-none focus:border-gold transition-colors [&::-webkit-search-cancel-button]:hidden"
    />
    {value && (
      <button
        type="button"
        onClick={() => onChange('')}
        aria-label="Clear search"
        className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full p-1 text-muted-foreground hover:text-primary transition-colors"
      >
        <X className="h-3.5 w-3.5" />
      </button>
    )}
  </div>
);

const Pager = ({ page, pageCount, onPage }) => (pageCount > 1 ? (
  <div className="flex items-center justify-center gap-4 mt-6">
    <button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)} className={pagerBtn}>
      Previous
    </button>
    <span className="text-sm text-muted-foreground">Page {page} of {pageCount}</span>
    <button type="button" disabled={page >= pageCount} onClick={() => onPage(page + 1)} className={pagerBtn}>
      Next
    </button>
  </div>
) : null);

/** Sort + search + paginate a list in memory (resets to page 1 on any change). */
function useTableView(items, columns, toText, initialSort) {
  const [query, setQueryState] = useState('');
  const [sort, setSort] = useState(initialSort);
  const [page, setPage] = useState(1);
  const indexed = useMemo(() => items.map((item) => ({ item, text: toText(item) })), [items, toText]);

  const visible = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const col = columns.find((c) => c.key === sort.key);
    const sign = sort.dir === 'asc' ? 1 : -1;
    return indexed
      .filter(({ text }) => terms.every((t) => text.includes(t)))
      .map(({ item }) => item)
      .sort((a, b) => sign * compare(col.get(a), col.get(b)));
  }, [indexed, query, sort, columns]);

  const pageCount = Math.max(1, Math.ceil(visible.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  return {
    query,
    setQuery: (value) => { setQueryState(value); setPage(1); },
    sort,
    onSort: (key) => {
      setSort((prev) => (prev.key === key
        ? { key, dir: prev.dir === 'asc' ? 'desc' : 'asc' }
        : { key, dir: columns.find((c) => c.key === key).dir }));
      setPage(1);
    },
    visible,
    rows: visible.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE),
    page: currentPage,
    pageCount,
    setPage,
  };
}

const QUOTE_COLUMNS = [
  { key: 'created', label: 'Date', get: (q) => q.created || '', dir: 'desc' },
  { key: 'name', label: 'Name', get: (q) => q.full_name || '', dir: 'asc' },
  { key: 'contact', label: 'Contact', get: (q) => q.email || q.phone || '', dir: 'asc' },
  { key: 'city', label: 'City', get: (q) => q.city || '', dir: 'asc' },
  { key: 'product', label: 'Product', get: (q) => q.product_name || q.category || '', dir: 'asc' },
  { key: 'quantity', label: 'Quantity', get: (q) => q.quantity || '', dir: 'desc' },
  { key: 'flag', label: 'Flag', get: (q) => quoteFlagMeta(quoteFlag(q)).rank, dir: 'asc' },
  { key: 'message', label: 'Message', get: (q) => q.message || '', dir: 'asc' },
];

const quoteText = (q) => [
  formatOrderDate(q.created), q.full_name, q.company, q.email, q.phone, q.city,
  q.category, q.product_name, q.quantity, quoteFlagMeta(quoteFlag(q)).label, q.message,
].filter(Boolean).join(' ').toLowerCase();

const isRecentQuote = (q, now) => now - orderTime(q) < 7 * DAY_MS;

/** Prefilled WhatsApp greeting that references the customer's request. */
const quoteReplyText = (q) => {
  const name = String(q.full_name || '').trim().split(/\s+/)[0];
  const item = q.product_name || q.category;
  const qty = q.quantity ? ` (${q.quantity})` : '';
  return [
    `Hi${name ? ` ${name}` : ''}, thank you for your quote request with Iconic Handicraft`,
    item ? ` for ${item}${qty}.` : '.',
    ' We would be happy to help with your requirement.',
  ].join('');
};

/** Label/value pair in the expanded quote row; hidden when empty. */
const Detail = ({ label, children }) => (children ? (
  <div>
    <p className="text-[10px] uppercase tracking-[0.2em] text-gold">{label}</p>
    <p className="mt-1 text-sm text-foreground/90 break-words">{children}</p>
  </div>
) : null);

const QuotesPanel = ({ list, flagEditor }) => {
  const { items: quotes, loading, error, reload, loadedAt } = list;
  const view = useTableView(quotes, QUOTE_COLUMNS, quoteText, { key: 'created', dir: 'desc' });
  const [openId, setOpenId] = useState(null);

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  }
  if (error) {
    return (
      <div className="text-center py-12">
        <p className="text-destructive text-sm mb-4">{error}</p>
        <button type="button" onClick={reload} className={pagerBtn}>Try again</button>
      </div>
    );
  }
  if (quotes.length === 0) {
    return (
      <div className="text-center py-12">
        <FileText className="h-10 w-10 text-muted-foreground mx-auto mb-4" strokeWidth={1.25} />
        <p className="font-display text-xl text-primary">No quote requests yet</p>
      </div>
    );
  }

  const recent = quotes.filter((q) => isRecentQuote(q, loadedAt)).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <SearchBox
          value={view.query}
          onChange={view.setQuery}
          placeholder="Search name, company, email, phone, city, product…"
          label="Search quote requests"
        />
        <p className="text-xs text-muted-foreground">
          {view.visible.length === quotes.length
            ? `${formatCount(quotes.length)} requests`
            : `${formatCount(view.visible.length)} of ${formatCount(quotes.length)} requests`}
          {recent > 0 && <span className="text-sky-700"> · {formatCount(recent)} in the last 7 days</span>}
        </p>
      </div>

      <div className="rounded-xl border border-border">
        <Table className="min-w-[1180px]">
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              {QUOTE_COLUMNS.map((col) => (
                <SortHeader key={col.key} col={col} sort={view.sort} onSort={view.onSort} />
              ))}
              <TableHead className="w-10" aria-label="Expand" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={QUOTE_COLUMNS.length + 1} className="py-12 text-center text-sm text-muted-foreground">
                  No requests match “{view.query.trim()}”.{' '}
                  <button type="button" onClick={() => view.setQuery('')} className="underline hover:text-primary">
                    Clear search
                  </button>
                </TableCell>
              </TableRow>
            ) : view.rows.map((q) => {
              const open = openId === q.id;
              const toggle = () => setOpenId(open ? null : q.id);
              const waUrl = open ? getCustomerWhatsAppUrl(q.phone, quoteReplyText(q)) : null;
              return (
                <React.Fragment key={q.id}>
                  <TableRow
                    onClick={(e) => {
                      // Ignore clicks bubbling from the portaled flag popup, the row's
                      // own links/buttons, and text selections.
                      if (!e.currentTarget.contains(e.target)) return;
                      if (e.target.closest('a, button') || window.getSelection()?.toString()) return;
                      toggle();
                    }}
                    className={cn(
                      'cursor-pointer border-border hover:bg-[hsl(var(--background))]',
                      open && 'border-b-0 bg-[hsl(var(--background))]',
                    )}
                  >
                    <TableCell className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">
                      <span className="inline-flex items-center gap-2">
                        {isRecentQuote(q, loadedAt) && (
                          <Dot className="bg-sky-500" />
                        )}
                        {formatOrderDate(q.created)}
                      </span>
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <div className="max-w-[14rem]">
                        <p className="truncate font-medium text-primary">{q.full_name || '—'}</p>
                        {q.company && <p className="truncate text-xs text-muted-foreground">{q.company}</p>}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <div className="max-w-[16rem]">
                        {q.email && (
                          <a href={`mailto:${q.email}`} className="block truncate text-foreground/90 hover:text-gold transition-colors">
                            {q.email}
                          </a>
                        )}
                        {q.phone && (
                          <a href={`tel:${q.phone}`} className="block truncate text-xs text-muted-foreground hover:text-gold transition-colors">
                            {q.phone}
                          </a>
                        )}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">{q.city || '—'}</TableCell>
                    <TableCell className="px-3 py-3.5">
                      <div className="max-w-[14rem]">
                        <p className="truncate text-foreground/90">{q.product_name || '—'}</p>
                        {q.category && <p className="truncate text-xs text-muted-foreground">{q.category}</p>}
                      </div>
                    </TableCell>
                    <TableCell className="px-3 py-3.5 whitespace-nowrap text-muted-foreground">{q.quantity || '—'}</TableCell>
                    <TableCell className="px-3 py-3.5">
                      <FlagCell
                        value={quoteFlag(q)}
                        saving={flagEditor.savingIds.has(q.id)}
                        onChange={(flag) => flagEditor.changeFlag(q, flag)}
                        flags={QUOTE_FLAGS}
                        getMeta={quoteFlagMeta}
                      />
                    </TableCell>
                    <TableCell className="px-3 py-3.5">
                      <p className="max-w-[18rem] truncate text-muted-foreground">{q.message || '—'}</p>
                    </TableCell>
                    <TableCell className="px-2 py-3.5">
                      <button
                        type="button"
                        onClick={toggle}
                        aria-expanded={open}
                        aria-label={open ? 'Hide details' : 'Show details'}
                        className="inline-flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground hover:text-gold transition-colors"
                      >
                        <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} />
                      </button>
                    </TableCell>
                  </TableRow>
                  {open && (
                    <TableRow className="border-border bg-[hsl(var(--background))] hover:bg-[hsl(var(--background))]">
                      <TableCell colSpan={QUOTE_COLUMNS.length + 1} className="px-6 pb-6 pt-1">
                        <div className="grid gap-5 rounded-xl border border-border bg-white p-5 md:grid-cols-[2fr_1fr]">
                          <div>
                            <p className="text-[10px] uppercase tracking-[0.2em] text-gold">Message</p>
                            <p className="mt-2 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground/90">
                              {q.message || 'No message provided.'}
                            </p>
                          </div>
                          <div className="grid content-start gap-4 sm:grid-cols-2 md:grid-cols-1">
                            <Detail label="Received">{formatOrderDate(q.created)}</Detail>
                            <Detail label="Company">{q.company}</Detail>
                            <Detail label="Category">{q.category}</Detail>
                            <Detail label="Quantity">{q.quantity}</Detail>
                            <div className="flex flex-wrap gap-2 pt-1">
                              {q.email && (
                                <a
                                  href={`mailto:${q.email}?subject=${encodeURIComponent('Your quote request — Iconic Handicraft')}`}
                                  className="inline-flex items-center gap-1.5 rounded-full bg-primary px-4 py-2 text-xs text-primary-foreground hover:bg-[hsl(133_23%_33%)] transition-colors"
                                >
                                  <Mail className="h-3.5 w-3.5" /> Reply by email
                                </a>
                              )}
                              {waUrl && (
                                <a
                                  href={waUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1.5 rounded-full bg-[#25D366] px-4 py-2 text-xs text-white hover:bg-[#1ebe5b] transition-colors"
                                >
                                  <MessageCircle className="h-3.5 w-3.5" /> Reply on WhatsApp
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </TableCell>
                    </TableRow>
                  )}
                </React.Fragment>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <Pager page={view.page} pageCount={view.pageCount} onPage={view.setPage} />
    </>
  );
};

/* ------------------------------ Products tab ------------------------------ */

/**
 * Live store catalog (Hostinger store API, shared session cache with the
 * storefront). Loads lazily the first time `enabled` is true; `reload`
 * bypasses the cache to pick up store edits.
 */
function useStoreCatalog(enabled) {
  const [state, setState] = useState({
    products: [], categories: [], loading: false, loaded: false, error: '',
  });
  const seqRef = useRef(0);

  const load = useCallback(async (fresh) => {
    const seq = ++seqRef.current;
    if (fresh) clearStoreProductsCache();
    setState((s) => ({ ...s, loading: true, error: '' }));
    try {
      const { products, categories } = await getAllStoreProducts();
      if (seq !== seqRef.current) return;
      setState({ products: products || [], categories: categories || [], loading: false, loaded: true, error: '' });
    } catch (err) {
      if (seq !== seqRef.current) return;
      const msg = err?.message || 'Could not load products.';
      toast.error(msg);
      setState((s) => ({ ...s, loading: false, loaded: true, error: msg }));
    }
  }, []);

  useEffect(() => {
    if (enabled && !state.loaded && !state.loading) load(false);
  }, [enabled, state.loaded, state.loading, load]);

  const reload = useCallback(() => load(true), [load]);
  return { ...state, reload };
}

/** Price actually charged for a variant (sale price when set). */
const variantPrice = (v) => (v?.sale_price_in_cents > 0 ? v.sale_price_in_cents : v?.price_in_cents || 0);
const variantPriceLabel = (v) => (v?.sale_price_in_cents > 0 ? v.sale_price_formatted : v?.price_formatted) || '—';

const productImages = (p) => {
  const gallery = [...(p.images || [])].sort((a, b) => a.order - b.order).map((i) => i.url).filter(Boolean);
  return gallery.length ? gallery : [p.image].filter(Boolean);
};

/** Flattens a store product into the values the table shows, sorts and searches. */
const toProductRow = (p, categoryTitles) => {
  const variants = p.variants || [];
  const priced = variants.filter((v) => variantPrice(v) > 0).sort((a, b) => variantPrice(a) - variantPrice(b));
  const cheapest = priced[0];
  const dearest = priced[priced.length - 1];
  const tracked = variants.filter((v) => v.manage_inventory);
  const categories = (p.collections || []).map((c) => categoryTitles[c.collection_id]).filter(Boolean);
  const skus = [...new Set(variants.map((v) => v.sku).filter(Boolean))];
  return {
    id: p.id,
    product: p,
    title: p.title || '(untitled)',
    subtitle: p.subtitle || '',
    image: productImages(p)[0] || null,
    categories,
    categoryText: categories.join(', '),
    skus,
    variantCount: variants.length,
    minPrice: cheapest ? variantPrice(cheapest) : p.price_in_cents || 0,
    priceLabel: !cheapest
      ? p.price_formatted || '—'
      : variantPrice(cheapest) === variantPrice(dearest)
        ? variantPriceLabel(cheapest)
        : `${variantPriceLabel(cheapest)} – ${variantPriceLabel(dearest)}`,
    // null = stock not tracked for any variant
    stock: tracked.length ? tracked.reduce((n, v) => n + (Number(v.inventory_quantity) || 0), 0) : null,
    available: p.purchasable !== false,
    updated_at: p.updated_at || '',
  };
};

const PRODUCT_COLUMNS = [
  { key: 'title', label: 'Product', get: (r) => r.title, dir: 'asc' },
  { key: 'category', label: 'Category', get: (r) => r.categoryText, dir: 'asc' },
  { key: 'sku', label: 'SKU', get: (r) => r.skus[0] || '', dir: 'asc' },
  { key: 'price', label: 'Price', get: (r) => r.minPrice, dir: 'asc', right: true },
  { key: 'variants', label: 'Variants', get: (r) => r.variantCount, dir: 'desc', right: true },
  { key: 'stock', label: 'Stock', get: (r) => (r.stock == null ? -1 : r.stock), dir: 'desc', right: true },
  { key: 'status', label: 'Status', get: (r) => (r.available ? 0 : 1), dir: 'asc' },
  { key: 'updated', label: 'Updated', get: (r) => r.updated_at, dir: 'desc' },
];

const productText = (r) => [
  r.title, r.subtitle, r.categoryText, ...r.skus, r.priceLabel,
  r.available ? 'available' : 'unavailable', r.id,
  ...(r.product.variants || []).map((v) => v.title),
].filter(Boolean).join(' ').toLowerCase();

const AVAILABLE_PILL = { label: 'Available', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' };
const UNAVAILABLE_PILL = { label: 'Unavailable', pill: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' };

const StockLabel = ({ stock }) => {
  if (stock == null) return <span className="text-muted-foreground">Not tracked</span>;
  if (stock <= 0) return <span className="font-medium text-rose-700">Out of stock</span>;
  return <span className="tabular-nums text-foreground/90">{formatCount(stock)}</span>;
};

const ProductThumb = ({ src, alt, className }) => (
  src ? (
    <img src={src} alt={alt} loading="lazy" className={cn('rounded-lg object-cover bg-[hsl(var(--background))]', className)} />
  ) : (
    <span className={cn('inline-flex items-center justify-center rounded-lg bg-[hsl(var(--background))] text-muted-foreground', className)}>
      <ImageOff className="h-4 w-4" />
    </span>
  )
);

const SheetSection = ({ title, children }) => (
  <section className="border-t border-border pt-5">
    <h4 className="mb-3 text-[10px] uppercase tracking-[0.25em] text-gold">{title}</h4>
    {children}
  </section>
);

/** Right-side panel with every detail of one store product. */
const ProductSheet = ({ row: openRow, onClose }) => {
  const [imageIdx, setImageIdx] = useState(0);
  // Keep rendering the last product while the panel animates closed, so it
  // doesn't flash empty when `openRow` becomes null.
  const lastRowRef = useRef(openRow);
  if (openRow) lastRowRef.current = openRow;
  const row = openRow || lastRowRef.current;
  const p = row?.product;
  const images = p ? productImages(p) : [];
  const seo = p?.seo_settings && typeof p.seo_settings === 'object' ? p.seo_settings : null;

  return (
    <Sheet open={Boolean(openRow)} onOpenChange={(open) => { if (!open) { onClose(); setImageIdx(0); } }}>
      <SheetContent side="right" className="w-full overflow-y-auto bg-white sm:max-w-2xl">
        {p && (
          <div className="space-y-6">
            <SheetHeader className="space-y-3 pr-6 text-left">
              <div className="flex flex-wrap items-center gap-2">
                <Pill {...(row.available ? AVAILABLE_PILL : UNAVAILABLE_PILL)} />
                {p.ribbon_text && (
                  <span className="rounded-full bg-[hsl(var(--gold)/0.15)] px-2.5 py-1 text-[10px] uppercase tracking-wider text-primary">
                    {p.ribbon_text}
                  </span>
                )}
              </div>
              <SheetTitle className="font-display text-3xl font-normal leading-tight text-primary">{row.title}</SheetTitle>
              <SheetDescription className="text-sm">
                {row.subtitle || 'Store product details'}
              </SheetDescription>
              <div className="flex flex-wrap items-center gap-3 text-sm">
                <span className="font-display text-2xl text-primary">{row.priceLabel}</span>
                <a
                  href={`/product/${encodeURIComponent(p.id)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs hover:border-gold transition-colors"
                >
                  <ExternalLink className="h-3.5 w-3.5" /> View on site
                </a>
              </div>
            </SheetHeader>

            {images.length > 0 && (
              <div className="space-y-3">
                <ProductThumb
                  src={images[Math.min(imageIdx, images.length - 1)]}
                  alt={row.title}
                  className="aspect-square w-full max-h-[22rem] object-contain"
                />
                {images.length > 1 && (
                  <div className="flex flex-wrap gap-2">
                    {images.map((src, i) => (
                      <button
                        // Index-based: a gallery may legitimately repeat the same URL.
                        key={i}
                        type="button"
                        onClick={() => setImageIdx(i)}
                        aria-label={`Show image ${i + 1}`}
                        className={cn(
                          'rounded-lg ring-offset-2 transition',
                          i === imageIdx ? 'ring-2 ring-[hsl(var(--gold))]' : 'opacity-70 hover:opacity-100',
                        )}
                      >
                        <ProductThumb src={src} alt="" className="h-14 w-14" />
                      </button>
                    ))}
                  </div>
                )}
              </div>
            )}

            <SheetSection title="Overview">
              <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-sm">
                <div><dt className="text-xs text-muted-foreground">Category</dt><dd className="text-foreground/90">{row.categoryText || '—'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Stock</dt><dd><StockLabel stock={row.stock} /></dd></div>
                <div><dt className="text-xs text-muted-foreground">Variants</dt><dd className="text-foreground/90">{row.variantCount}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Type</dt><dd className="text-foreground/90">{p.type?.value || '—'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">Last updated</dt><dd className="text-foreground/90">{formatOrderDate(p.updated_at) || '—'}</dd></div>
                <div><dt className="text-xs text-muted-foreground">URL handle</dt><dd className="break-all text-foreground/90">{p.url_handle || '—'}</dd></div>
                <div className="col-span-2"><dt className="text-xs text-muted-foreground">Product ID</dt><dd className="break-all font-mono text-xs text-foreground/90">{p.id}</dd></div>
              </dl>
            </SheetSection>

            {(p.variants || []).length > 0 && (
              <SheetSection title={`Variants (${p.variants.length})`}>
                <div className="overflow-x-auto rounded-xl border border-border">
                  <table className="w-full min-w-[520px] text-sm">
                    <thead>
                      <tr className="border-b border-border text-left text-[11px] uppercase tracking-wider text-muted-foreground">
                        <th className="px-3 py-2 font-medium">Variant</th>
                        <th className="px-3 py-2 font-medium">SKU</th>
                        <th className="px-3 py-2 text-right font-medium">Price</th>
                        <th className="px-3 py-2 font-medium">Size</th>
                        <th className="px-3 py-2 font-medium">Weight</th>
                        <th className="px-3 py-2 text-right font-medium">Stock</th>
                      </tr>
                    </thead>
                    <tbody>
                      {p.variants.map((v) => (
                        <tr key={v.id} className="border-b border-border last:border-0">
                          <td className="px-3 py-2.5 text-foreground/90">{v.title || 'Default'}</td>
                          <td className="px-3 py-2.5 font-mono text-xs text-muted-foreground">{v.sku || '—'}</td>
                          <td className="px-3 py-2.5 text-right whitespace-nowrap">
                            {v.sale_price_in_cents > 0 ? (
                              <>
                                <span className="text-primary">{v.sale_price_formatted}</span>{' '}
                                <span className="text-xs text-muted-foreground line-through">{v.price_formatted}</span>
                              </>
                            ) : (
                              <span className="text-primary">{v.price_formatted || '—'}</span>
                            )}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">
                            {formatDimensions(getVariantDimensions(p, v)) || '—'}
                          </td>
                          <td className="px-3 py-2.5 whitespace-nowrap text-muted-foreground">{formatWeight(v.weight) || '—'}</td>
                          <td className="px-3 py-2.5 text-right">
                            <StockLabel stock={v.manage_inventory ? Number(v.inventory_quantity) || 0 : null} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </SheetSection>
            )}

            {(p.options || []).length > 0 && (
              <SheetSection title="Options">
                <dl className="space-y-2 text-sm">
                  {p.options.map((opt) => (
                    <div key={opt.id || opt.title} className="flex flex-wrap items-baseline gap-2">
                      <dt className="text-muted-foreground">{opt.title}:</dt>
                      <dd className="text-foreground/90">
                        {[...new Set((opt.values || []).map((v) => v.value).filter(Boolean))].join(', ') || '—'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </SheetSection>
            )}

            {p.description && (
              <SheetSection title="Description">
                {/* Store-authored HTML, rendered exactly as on the public product page. */}
                <div
                  className="prose prose-sm max-w-none font-light text-muted-foreground"
                  dangerouslySetInnerHTML={{ __html: p.description }}
                />
              </SheetSection>
            )}

            {(p.additional_info || []).map((info) => (
              <SheetSection key={info.id || info.title} title={info.title || 'More information'}>
                <div
                  className="prose prose-sm max-w-none font-light text-muted-foreground"
                  dangerouslySetInnerHTML={{ __html: info.description }}
                />
              </SheetSection>
            ))}

            {seo && (typeof seo.title === 'string' || typeof seo.description === 'string') && (
              <SheetSection title="SEO">
                <dl className="space-y-2 text-sm">
                  {typeof seo.title === 'string' && seo.title && (
                    <div><dt className="text-xs text-muted-foreground">Title</dt><dd className="text-foreground/90">{seo.title}</dd></div>
                  )}
                  {typeof seo.description === 'string' && seo.description && (
                    <div><dt className="text-xs text-muted-foreground">Description</dt><dd className="text-foreground/90">{seo.description}</dd></div>
                  )}
                </dl>
              </SheetSection>
            )}
          </div>
        )}
      </SheetContent>
    </Sheet>
  );
};

const ProductsPanel = ({ catalog }) => {
  const { products, categories, loading, loaded, error, reload } = catalog;
  const categoryTitles = useMemo(
    () => Object.fromEntries((categories || []).map((c) => [c.id, c.title])),
    [categories],
  );
  const rows = useMemo(() => products.map((p) => toProductRow(p, categoryTitles)), [products, categoryTitles]);
  const view = useTableView(rows, PRODUCT_COLUMNS, productText, { key: 'title', dir: 'asc' });
  const [openId, setOpenId] = useState(null);
  const openRow = rows.find((r) => r.id === openId) || null;

  if (!loaded || (loading && rows.length === 0)) {
    return (
      <div className="flex justify-center py-12">
        <Loader2 className="h-7 w-7 animate-spin text-primary" />
      </div>
    );
  }
  if (error && rows.length === 0) {
    return (
      <div className="text-center py-12">
        <p className="text-destructive text-sm mb-4">{error}</p>
        <button type="button" onClick={reload} className={pagerBtn}>Try again</button>
      </div>
    );
  }
  if (rows.length === 0) {
    return (
      <div className="text-center py-12">
        <ShoppingBag className="h-10 w-10 text-muted-foreground mx-auto mb-4" strokeWidth={1.25} />
        <p className="font-display text-xl text-primary">No products in the store yet</p>
      </div>
    );
  }

  const available = rows.filter((r) => r.available).length;

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <SearchBox
          value={view.query}
          onChange={view.setQuery}
          placeholder="Search product, category, SKU, variant…"
          label="Search products"
        />
        <div className="flex flex-wrap items-center gap-3 text-xs text-muted-foreground">
          <span>
            {view.visible.length === rows.length
              ? `${formatCount(rows.length)} products`
              : `${formatCount(view.visible.length)} of ${formatCount(rows.length)} products`}
            <span className="text-emerald-700"> · {formatCount(available)} available</span>
          </span>
          <button
            type="button"
            onClick={reload}
            disabled={loading}
            className="inline-flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 hover:border-gold transition-colors disabled:opacity-50"
          >
            <RefreshCw className={cn('h-3.5 w-3.5', loading && 'animate-spin')} /> Refresh
          </button>
        </div>
      </div>

      <div className="rounded-xl border border-border">
        <Table className="min-w-[1080px]">
          <TableHeader>
            <TableRow className="border-border hover:bg-transparent">
              {PRODUCT_COLUMNS.map((col) => (
                <SortHeader key={col.key} col={col} sort={view.sort} onSort={view.onSort} />
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {view.rows.length === 0 ? (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={PRODUCT_COLUMNS.length} className="py-12 text-center text-sm text-muted-foreground">
                  No products match “{view.query.trim()}”.{' '}
                  <button type="button" onClick={() => view.setQuery('')} className="underline hover:text-primary">
                    Clear search
                  </button>
                </TableCell>
              </TableRow>
            ) : view.rows.map((r) => (
              <TableRow
                key={r.id}
                onClick={(e) => {
                  if (e.target.closest('a, button') || window.getSelection()?.toString()) return;
                  setOpenId(r.id);
                }}
                className="cursor-pointer border-border hover:bg-[hsl(var(--background))]"
              >
                <TableCell className="px-3 py-3">
                  <div className="flex items-center gap-3">
                    <ProductThumb src={r.image} alt="" className="h-11 w-11 shrink-0" />
                    <div className="min-w-0 max-w-[18rem]">
                      <button
                        type="button"
                        onClick={() => setOpenId(r.id)}
                        className="block max-w-full truncate text-left font-medium text-primary hover:text-gold transition-colors"
                      >
                        {r.title}
                      </button>
                      {r.subtitle && <p className="truncate text-xs text-muted-foreground">{r.subtitle}</p>}
                    </div>
                  </div>
                </TableCell>
                <TableCell className="px-3 py-3">
                  <p className="max-w-[12rem] truncate text-muted-foreground" title={r.categoryText}>{r.categoryText || '—'}</p>
                </TableCell>
                <TableCell className="px-3 py-3 whitespace-nowrap font-mono text-xs text-muted-foreground">
                  {r.skus[0] || '—'}
                  {r.skus.length > 1 && <span className="ml-1 font-sans">+{r.skus.length - 1}</span>}
                </TableCell>
                <TableCell className="px-3 py-3 text-right whitespace-nowrap text-primary">{r.priceLabel}</TableCell>
                <TableCell className="px-3 py-3 text-right tabular-nums text-muted-foreground">{r.variantCount}</TableCell>
                <TableCell className="px-3 py-3 text-right"><StockLabel stock={r.stock} /></TableCell>
                <TableCell className="px-3 py-3"><Pill {...(r.available ? AVAILABLE_PILL : UNAVAILABLE_PILL)} /></TableCell>
                <TableCell className="px-3 py-3 whitespace-nowrap text-muted-foreground">{formatOrderDate(r.updated_at) || '—'}</TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      <Pager page={view.page} pageCount={view.pageCount} onPage={view.setPage} />

      <ProductSheet row={openRow} onClose={() => setOpenId(null)} />
    </>
  );
};

/* -------------------------------------------------------------------------- */

const ADMIN_TABS = [
  { key: 'orders', label: 'Orders', icon: Package },
  { key: 'quotes', label: 'Quote requests', icon: FileText },
  { key: 'products', label: 'Products', icon: ShoppingBag },
];

const AdminTabs = ({ value, onChange, counts }) => (
  <div role="tablist" aria-label="Admin sections" className="mb-8 inline-flex max-w-full overflow-x-auto rounded-full border border-border bg-white p-1">
    {ADMIN_TABS.map(({ key, label, icon: Icon }) => {
      const active = value === key;
      return (
        <button
          key={key}
          type="button"
          role="tab"
          aria-selected={active}
          onClick={() => onChange(key)}
          className={cn(
            'inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full px-5 py-2 text-sm transition-colors',
            active ? 'bg-primary text-primary-foreground' : 'text-muted-foreground hover:text-primary',
          )}
        >
          <Icon className="h-4 w-4" />
          {label}
          {counts[key] != null && (
            <span
              className={cn(
                'rounded-full px-2 py-0.5 text-[11px] tabular-nums',
                active ? 'bg-white/20' : 'bg-[hsl(var(--background))]',
              )}
            >
              {formatCount(counts[key])}
            </span>
          )}
        </button>
      );
    })}
  </div>
);

/**
 * Loads an admin list endpoint ({ items }) once per session. Stale responses
 * (a newer reload already started) are ignored; `loadedAt` is the time of the
 * last successful load.
 */
function useAdminList(path, errorLabel) {
  const { session, logout } = useAdminAuth();
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [loadedAt, setLoadedAt] = useState(Date.now);
  const seqRef = useRef(0);

  const onUnauthorized = useCallback(() => {
    logout();
    window.location.assign('/admin/login');
  }, [logout]);

  const reload = useCallback(async () => {
    if (!session) return;
    const seq = ++seqRef.current;
    setLoading(true);
    setError('');
    try {
      const data = await adminApiJson(session, path, {}, onUnauthorized);
      if (seq !== seqRef.current) return;
      setItems(data.items || []);
      setLoadedAt(Date.now());
    } catch (err) {
      if (seq !== seqRef.current || err instanceof AdminUnauthorizedError) return;
      const msg = err?.message || `Could not load ${errorLabel}.`;
      setError(msg);
      toast.error(msg);
      setItems([]);
    } finally {
      if (seq === seqRef.current) setLoading(false);
    }
  }, [path, errorLabel, session, onUnauthorized]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { items, setItems, loading, error, reload, loadedAt, session, onUnauthorized };
}

/**
 * Optimistic flag editing for a useAdminList list: the row updates at once and
 * its edit button stays disabled until the PATCH settles, so requests for one
 * record can never reach the server out of order; failures roll back.
 * Lives in the page (not the tab panel) so an in-flight save survives tab switches.
 */
function useFlagEditor(list, basePath, currentFlag) {
  const { setItems, session, onUnauthorized } = list;
  const [savingIds, setSavingIds] = useState(() => new Set());

  const changeFlag = useCallback(async (record, flag) => {
    const previous = currentFlag(record);
    if (flag === previous) return;
    const setRow = (patch) =>
      setItems((prev) => prev.map((r) => (r.id === record.id ? { ...r, ...patch } : r)));
    const markSaving = (saving) =>
      setSavingIds((prev) => {
        const next = new Set(prev);
        if (saving) next.add(record.id); else next.delete(record.id);
        return next;
      });

    setRow({ flag });
    markSaving(true);
    try {
      await adminApiJson(
        session,
        `${basePath}/${record.id}`,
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
  }, [setItems, session, onUnauthorized, basePath, currentFlag]);

  return { savingIds, changeFlag };
}

const AdminOrdersPage = () => {
  const { logout } = useAdminAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const tab = ADMIN_TABS.some((t) => t.key === tabParam) ? tabParam : 'orders';
  const ordersList = useAdminList('/admin/orders', 'orders');
  const {
    items: orders, loading, error: loadError, reload: load, loadedAt: ordersLoadedAt,
  } = ordersList;
  const { savingIds, changeFlag: handleFlagChange } = useFlagEditor(ordersList, '/admin/orders', orderFlag);
  const quotesList = useAdminList('/admin/quotes', 'quote requests');
  const quoteFlagEditor = useFlagEditor(quotesList, '/admin/quotes', quoteFlag);
  // Store catalog loads only once the Products tab is first opened.
  const catalog = useStoreCatalog(tab === 'products');
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState({ key: 'created', dir: 'desc' });
  const [period, setPeriod] = useState('all');
  // Reference "now" for period windows: the later of the last reload and the
  // last period click, so a tab left open overnight / across a month never goes stale.
  const [periodClickedAt, setPeriodClickedAt] = useState(0);
  const periodNow = Math.max(ordersLoadedAt, periodClickedAt);
  const [filter, setFilter] = useState(null); // ATTENTION | flag value | null
  const [page, setPage] = useState(1);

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
    setPeriodClickedAt(Date.now());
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
          <SearchBox
            value={query}
            onChange={handleSearch}
            placeholder="Search order, product, customer, phone, city, status, flag…"
            label="Search orders"
          />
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

        <Pager page={currentPage} pageCount={pageCount} onPage={setPage} />
      </>
    );
  }

  const title = { orders: 'All Orders', quotes: 'Quote Requests', products: 'Products' }[tab];
  const setTab = (key) => setSearchParams(key === 'orders' ? {} : { tab: key }, { replace: true });

  return (
    <AdminGate>
      <Helmet>
        <title>{`${title} — Admin`}</title>
        <meta name="robots" content="noindex" />
      </Helmet>
      <section className="pt-32 md:pt-40 pb-20 bg-[hsl(var(--background))]">
        <div className="mx-auto max-w-[90rem] px-6">
          <div className="flex flex-wrap items-end justify-between gap-4 mb-8">
            <div>
              <span className="text-gold tracking-[0.35em] uppercase text-xs block">Administration</span>
              <h1 className="font-display text-primary text-4xl md:text-5xl mt-4">{title}</h1>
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

          <AdminTabs
            value={tab}
            onChange={setTab}
            counts={{
              orders: loading ? null : orders.length,
              quotes: quotesList.loading ? null : quotesList.items.length,
              products: catalog.loaded && !catalog.error ? catalog.products.length : null,
            }}
          />

          {tab === 'orders' && !loading && !loadError && orders.length > 0 && (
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
            {tab === 'quotes' && <QuotesPanel list={quotesList} flagEditor={quoteFlagEditor} />}
            {tab === 'products' && <ProductsPanel catalog={catalog} />}
            {tab === 'orders' && content}
          </div>
        </div>
      </section>
    </AdminGate>
  );
};

export default AdminOrdersPage;
