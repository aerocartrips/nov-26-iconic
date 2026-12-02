export const formatINR = (paise) =>
  `\u20b9${((paise || 0) / 100).toFixed(2)}`;

/** Whole rupees with Indian digit grouping, e.g. \u20b94,82,500 (dashboard totals). */
export const formatINRWhole = (paise) =>
  `\u20b9${Math.round((paise || 0) / 100).toLocaleString('en-IN')}`;

/** Statuses that mean the money was received (later fulfilment states included). */
export const PAID_STATUSES = new Set(['paid', 'processing', 'shipped', 'delivered']);

export const isPaidOrder = (order) => PAID_STATUSES.has(order?.status);

/** Epoch ms of `created`; PocketBase's "YYYY-MM-DD hh:mm:ss.sssZ" needs the T for Safari. */
export const orderTime = (order) => {
  const t = Date.parse(String(order?.created || '').replace(' ', 'T'));
  return Number.isNaN(t) ? 0 : t;
};

export const ORDER_STATUS_STYLES = {
  pending: 'bg-amber-100 text-amber-800',
  paid: 'bg-green-100 text-green-800',
  processing: 'bg-blue-100 text-blue-800',
  shipped: 'bg-indigo-100 text-indigo-800',
  delivered: 'bg-green-200 text-green-900',
  cancelled: 'bg-red-100 text-red-800',
  failed: 'bg-red-100 text-red-800',
};

/** Dot colour for each payment status, paired with ORDER_STATUS_STYLES. */
export const ORDER_STATUS_DOTS = {
  pending: 'bg-amber-500',
  paid: 'bg-green-600',
  processing: 'bg-blue-500',
  shipped: 'bg-indigo-500',
  delivered: 'bg-green-700',
  cancelled: 'bg-red-500',
  failed: 'bg-red-500',
};

/**
 * Admin-only tracking flag; empty on the record means "new".
 * Array order is the workflow order (also used when sorting by flag).
 */
export const ORDER_FLAGS = [
  { value: 'new', label: 'New', pill: 'bg-sky-50 text-sky-700 ring-sky-200', dot: 'bg-sky-500' },
  { value: 'pending', label: 'Pending', pill: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  { value: 'successful', label: 'Successful', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  { value: 'delivered', label: 'Delivered', pill: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500' },
  { value: 'complete', label: 'Complete', pill: 'bg-slate-100 text-slate-700 ring-slate-300', dot: 'bg-slate-600' },
  { value: 'canceled', label: 'Canceled', pill: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' },
];

/** Admin-only tracking flag for quote requests; empty means "new". Workflow order. */
export const QUOTE_FLAGS = [
  { value: 'new', label: 'New', pill: 'bg-sky-50 text-sky-700 ring-sky-200', dot: 'bg-sky-500' },
  { value: 'seen', label: 'Seen', pill: 'bg-slate-100 text-slate-700 ring-slate-300', dot: 'bg-slate-500' },
  { value: 'replied', label: 'Replied', pill: 'bg-violet-50 text-violet-700 ring-violet-200', dot: 'bg-violet-500' },
  { value: 'quoted', label: 'Quote sent', pill: 'bg-amber-50 text-amber-700 ring-amber-200', dot: 'bg-amber-500' },
  { value: 'won', label: 'Won', pill: 'bg-emerald-50 text-emerald-700 ring-emerald-200', dot: 'bg-emerald-500' },
  { value: 'cancelled', label: 'Cancelled', pill: 'bg-rose-50 text-rose-700 ring-rose-200', dot: 'bg-rose-500' },
];

/**
 * Lookup helpers for a flag list: `of(record)` returns the record's flag or the
 * first (default) value; `meta(value)` returns the flag config plus its `rank`.
 * Own-property checks so values like "toString" never count as flags.
 */
const flagSet = (flags) => {
  const byValue = Object.fromEntries(flags.map((f, rank) => [f.value, { ...f, rank }]));
  const fallback = flags[0].value;
  const has = (value) => Object.prototype.hasOwnProperty.call(byValue, value);
  return {
    of: (record) => (has(record?.flag) ? record.flag : fallback),
    meta: (value) => byValue[has(value) ? value : fallback],
  };
};

const orderFlags = flagSet(ORDER_FLAGS);
export const orderFlag = orderFlags.of;
export const flagMeta = orderFlags.meta;

const quoteFlags = flagSet(QUOTE_FLAGS);
export const quoteFlag = quoteFlags.of;
export const quoteFlagMeta = quoteFlags.meta;

export const formatOrderDate = (iso) => {
  if (!iso) return '';
  try {
    return new Date(iso).toLocaleDateString('en-IN', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
};

export const orderDisplayId = (order) =>
  order?.order_number || order?.razorpay_order_id || order?.id || '—';
