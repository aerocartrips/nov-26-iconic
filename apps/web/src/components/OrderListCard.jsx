import React from 'react';
import { Link } from 'react-router-dom';
import { ChevronRight } from 'lucide-react';
import {
  formatINR,
  ORDER_STATUS_STYLES,
  ORDER_FLAGS,
  orderFlag,
  formatOrderDate,
  orderDisplayId,
} from '@/lib/orders';

/**
 * The whole card links to the order via a stretched overlay link, so the
 * optional admin flag <select> is a sibling (not nested in <a>) and
 * interacting with it never opens the order.
 */
const OrderListCard = ({
  order, detailPath, showCustomer = false, onFlagChange, flagSaving = false,
}) => (
  <div className="relative border border-border rounded-xl p-5 hover:border-gold transition-colors">
    <Link
      to={detailPath}
      aria-label={`Open order ${orderDisplayId(order)}`}
      className="absolute inset-0 rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-gold"
    />
    <div className="flex flex-wrap items-start justify-between gap-3">
      <div>
        <p className="font-medium text-primary">{orderDisplayId(order)}</p>
        <p className="text-xs text-muted-foreground mt-1">
          {formatOrderDate(order.created)}
          {' · '}
          {(order.total_quantity || 0)} pieces
          {showCustomer && order.customer_email ? (
            <>
              {' · '}
              <span className="text-foreground/80">{order.customer_email}</span>
            </>
          ) : null}
        </p>
        {showCustomer && order.customer_name ? (
          <p className="text-xs text-muted-foreground mt-0.5">{order.customer_name}</p>
        ) : null}
      </div>
      <div className="flex items-center gap-3">
        <span
          className={`text-[10px] uppercase tracking-wider px-2.5 py-1 rounded-full font-medium ${
            ORDER_STATUS_STYLES[order.status] || 'bg-secondary text-muted-foreground'
          }`}
        >
          {order.status}
        </span>
        {onFlagChange && (
          <select
            aria-label="Order flag"
            value={orderFlag(order)}
            disabled={flagSaving}
            aria-busy={flagSaving}
            onChange={(e) => onFlagChange(order, e.target.value)}
            className="relative z-10 cursor-pointer text-[10px] uppercase tracking-wider font-medium pl-2.5 pr-1.5 py-1 rounded-full border border-gold/50 bg-white text-primary hover:border-gold focus:outline-none focus:border-gold transition-colors disabled:cursor-wait disabled:opacity-60"
          >
            {ORDER_FLAGS.map(({ value, label }) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        )}
        <span className="font-display text-lg text-primary">{formatINR(order.amount_in_paise)}</span>
        <ChevronRight className="h-4 w-4 text-muted-foreground" />
      </div>
    </div>
  </div>
);

export default OrderListCard;
