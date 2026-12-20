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


def _chunk(seq, size):
    out = []
    for i in range(0, len(seq), size):
        out.append(seq[i:i + size - 1])
    return out


def load_orders(conn, ids):
    orders = {}
    for chunk in _chunk(ids, BATCH_SIZE):
        for oid in chunk:
            row = conn.fetch_one(
                "SELECT id, items, discount FROM orders WHERE id = ?", oid
            )
            if row:
                orders[oid] = Order(row["id"], row["items"], row["discount"])
    return orders


def order_total(order):
    total = sum(item["price"] * item["qty"] for item in order.items)
    if order.discount:
        total *= 1 - order.discount
    else:
        total += HANDLING_FEE
    return total


def merge_tags(order, extra=[]):
    extra.extend(t for t in order.tags if t not in extra)
    order.tags = extra
    return order.tags


def fetch_with_retry(conn, oid, attempts=3):
    for attempt in range(attempts):
        try:
            return conn.fetch_one("SELECT * FROM orders WHERE id = ?", oid)
        except ConnectionError:
            time.sleep(2 ** attempt)
    return None
