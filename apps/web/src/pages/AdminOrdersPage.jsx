import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Helmet } from 'react-helmet';
import { Link, useNavigate } from 'react-router-dom';
import {
  Loader2, Package, LogOut, Star, Search, X, Pencil, Check,
  ArrowUpDown, ArrowUp, ArrowDown,
} from 'lucide-react';
import { toast } from 'sonner';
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
  formatOrderDate,
  orderDisplayId,
  orderFlag,
  flagMeta,
  ORDER_FLAGS,
  ORDER_STATUS_STYLES,
  ORDER_STATUS_DOTS,
} from '@/lib/orders';

const PAGE_SIZE = 25;

/** Sortable columns; `get` returns the comparable value (number or string). */
const COLUMNS = [
  { key: 'order', label: 'Order', get: (o) => orderDisplayId(o), dir: 'asc' },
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

const AdminOrdersPage = () => {
  const { session, logout } = useAdminAuth();
  const navigate = useNavigate();
  const [orders, setOrders] = useState([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState('');
  const [savingIds, setSavingIds] = useState(() => new Set());
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState({ key: 'created', dir: 'desc' });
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
      if (seq === loadSeq.current) setOrders(data.items || []);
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

  const indexed = useMemo(
    () => orders.map((o) => ({ order: o, text: searchText(o) })),
    [orders],
  );

  const visible = useMemo(() => {
    const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
    const col = COLUMN_BY_KEY[sort.key];
    const sign = sort.dir === 'asc' ? 1 : -1;
    return indexed
      .filter(({ text }) => terms.every((t) => text.includes(t)))
      .map(({ order }) => order)
      .sort((a, b) => sign * compare(col.get(a), col.get(b)));
  }, [indexed, query, sort]);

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
              placeholder="Search order, customer, phone, city, status, flag…"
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
          <p className="text-xs text-muted-foreground">
            {visible.length === orders.length
              ? `${orders.length} orders`
              : `${visible.length} of ${orders.length} orders`}
          </p>
        </div>

        <div className="rounded-xl border border-border">
          <Table className="min-w-[960px]">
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
                    No orders match “{query.trim()}”.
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

          <div className="bg-white border border-border rounded-2xl p-6 md:p-8">
            {content}
          </div>
        </div>
      </section>
    </AdminGate>
  );
};

export default AdminOrdersPage;
