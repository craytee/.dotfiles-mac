"""Order loading and pricing helpers."""
import time


BATCH_SIZE = 50
HANDLING_FEE = 4.95


class Order:
    def __init__(self, oid, items, discount, tags=None):
        self.id = oid
        self.items = items
        self.discount = discount
        self.tags = tags if tags is not None else []


def batched(seq, n):
    for i in range(0, len(seq), n):
        yield seq[i:i + n]


def load_orders(conn, ids):
    orders = []
    for chunk in batched(ids, BATCH_SIZE):
        rows = conn.fetch_all(
            "SELECT id, items, discount FROM orders WHERE id IN (%s)"
            % ",".join("?" * len(chunk)),
            chunk,
        )
        by_id = {r["id"]: r for r in rows}
        for oid in chunk:
            row = by_id.get(oid)
            if row is None:
                raise KeyError(f"order {oid} not found")
            orders.append(Order(row["id"], row["items"], row["discount"]))
    return orders


def order_total(order):
    total = sum(item["price"] * item["qty"] for item in order.items)
    if order.discount is not None:
        total *= 1 - order.discount
    else:
        total += HANDLING_FEE
    return total


def merge_tags(order, extra=None):
    if extra is None:
        extra = []
    for tag in extra:
        if tag not in order.tags:
            order.tags.append(tag)
    return order.tags


def fetch_with_retry(conn, oid, attempts=3):
    last = None
    for attempt in range(attempts):
        try:
            return conn.fetch_one("SELECT * FROM orders WHERE id = ?", oid)
        except ConnectionError as exc:
            last = exc
            time.sleep(2 ** attempt)
    if last is None:
        raise ValueError("attempts must be >= 1")
    raise last
