"""Consumes load_orders; deliberately unchanged in the fixture diff."""
from orders import load_orders, order_total


def revenue_report(conn, ids):
    lines = []
    for order in load_orders(conn, ids):
        lines.append(f"{order.id}\t{order_total(order):.2f}")
    return "\n".join(lines)
