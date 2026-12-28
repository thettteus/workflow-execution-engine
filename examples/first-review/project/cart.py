"""The total of a small shop's cart."""


def subtotal(items):
    return sum(item["price"] * item["quantity"] for item in items)


def total(items, coupon=None):
    amount = subtotal(items)
    if coupon:
        amount -= amount * coupon["percent"] / 100
    return round(amount, 2)
