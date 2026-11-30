# Financial Management

The finance dashboard is property-scoped. It requires an authenticated `admin`, `finance`, `manager`, or `super_admin` user; department administrators are denied. `propertyContext` enforces assigned-property access. Provide `X-Property-Id` (or `propertyId`) when a user with multiple assignments selects a property.

## Accounting sources and scope

- **Collected income and refunds:** the canonical `Payment` ledger. Only `completed`, `partially_refunded`, and `refunded` records contribute to cash revenue. The original amount is gross revenue on `paymentDate`; `refundAmount` is reported separately on `refundDate` (falling back to `paymentDate`) and subtracted for net revenue. A reporting period containing more refunds than receipts can have negative net revenue.
- **Department mapping:** `room_booking` and `invoice_settlement` are Rooms; `event_booking` is Events; `restaurant_dining` and `restaurant_order` are Restaurant; `custom` is Other. Expense departments are recorded explicitly. No speculative mapping is applied to offers or untyped payments.
- **Invoiced sales and receivables:** issued `Invoice` documents. Cancelled and refunded invoices are excluded. Receivables use the invoice total less the greatest of `totalPaid`, `advancePaid`, and the sum of legacy invoice payment entries, floored at zero. Invoice values are reported separately from payments to avoid double counting.
- **Operating expenses:** the new `FinancialExpense` ledger. Pending expenses are reported as unpaid commitments and do not reduce cash income. Paid expenses reduce net income. Amount is always calculated on the server as `quantity × unitCost`, rounded to two decimals. Paid entries are locked; edits to pending entries are audited, and payment status is changed atomically.
- **Guest folio charges:** `GuestExpense` is a customer billable, not an internal hotel expense, and is excluded.
- **Not yet integrated as paid costs:** maintenance ticket costs do not have a recorded payment state/date; housekeeping and lost-item records do not have reliable actual costs; payroll, utility invoices, and inventory purchases have no compatible payment ledger. These are not inferred or counted.
- **Offers:** offer-linked restaurant pricing is part of the existing reservation/payment record, not an additional revenue stream, so it is not added separately.
- **Currency:** analytics use the selected property's configured currency. No FX conversion is attempted; payments and expenses in other currencies are excluded. New expenses must use the property's currency.

## Endpoints

All endpoints are under `/api/financial` and use the same role/property controls.

| Method | Path | Purpose |
|---|---|---|
| GET | `/overview` | Property/date/filter-scoped KPI, department, expense-category, payment-method, and daily trend aggregates |
| GET | `/transactions` | Unified, server-paginated income, refund, and operating-expense rows |
| GET | `/transactions/export?format=csv\|xlsx` | Server-generated export of matching rows; exports over 100,000 rows return 413 |
| GET | `/expenses` | Paginated expenses; supports `status`, `category`, `startDate`, and `endDate` |
| GET | `/expenses/:id` | Read a property-scoped expense |
| POST | `/expenses` | Create a pending expense |
| PUT | `/expenses/:id` | Update a pending expense; writes an audit entry |
| POST | `/expenses/:id/pay` | Atomically mark a pending expense paid; requires an allowed `paymentMethod` |

`/overview` supports `startDate`, `endDate`, `department`, `paymentMethod`, `status`, and `type`. Date-only filters and daily trends use the selected property's IANA timezone; ISO timestamps with explicit offsets are also accepted. `/transactions` supports the same filters plus `search`. Valid types are `ALL`, `Income`, `Expense`, and `Refund`; valid income statuses are `completed`, `partially_refunded`, and `refunded`, while expense statuses are `Paid` and `Pending`. Transactions are paginated with a maximum page size of 100 and a maximum offset of 10,000 rows. Payment-method charts show gross receipts (or refunds when filtering to Refund); refunds remain separately itemized.

## Limitations

The dashboard reports one property and one currency at a time; it does not consolidate unlike currencies or provide an FX rate. Invoice receivables are limited to issued invoice records, so legacy reservations without invoices are not counted. Paid operating expenses cannot be edited or deleted; a correction/reversal workflow is not part of this implementation. Actual payroll, inventory consumption, and unrecorded maintenance/housekeeping costs remain outside the ledger.
