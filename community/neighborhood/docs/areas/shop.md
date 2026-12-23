# Shops, used goods and rentals

Requirement: PS-MERCHANT. All money here is practice money. No bank, card reader or tax service is connected.

## What a person can do

**Run a shop from one phone.** Open it, write a menu with sizes and extras, set stock and hours, share an order link, take pickup orders, take payments at the counter, send bills, return money, and read the day. A second location is a second shop with its own people, stock and money. The owner sees both. Its staff see only theirs.

**Buy from it.** Choose, see tax, discounts and tip as separate lines, then set the exact total aside. The shop is paid when the buyer shows a pickup code or says they have the order.

**Work in it.** Someone invited says yes first. A cashier sells and returns money up to a limit. A cashier cannot change prices, take money out or see what the shop earns.

**Buy something used, or rent a thing.** The money is set aside, the two people meet, and the buyer says yes or gets everything back. A rental has a calendar, condition notes from both sides, and a deposit held apart from the price.

## Rules the server enforces

| Rule | How |
|---|---|
| The price seen is the price paid | The buyer agrees to a fingerprint of the items, options, discounts, tax and tip. If anything moved, the old yes is refused and nothing is charged. |
| The last one sells once | Stock and money are reserved in one step. |
| A payment code pays once | A QR, link, tag or typed code only opens a request. It lasts 1 to 60 minutes. Only the buyer's own button pays it, and a request for a named person works for nobody else. |
| Tips are not sales | They go from the buyer to a named person who agreed to receive them. |
| Tax is a line, not a calculation | The merchant types it. |
| Two people for a cash gap | A difference over the shop's limit ($5 at first) needs a reason and a second person's signature. |
| A deposit is not a price | A claim needs a photo or a written account, cannot pass the deposit, and returns the rest at once. |
| A sale stays a sale | It cannot be reworked into a gift or an unprotected promise while it is open, or for 7 days after money was returned. |
| Age limits close one item | An item for adults is closed to anyone whose age is not confirmed. The rest of the menu works. |

## When something goes wrong

- **No answer from the shop** (15 minutes unless changed): all money and stock go back.
- **Not collected** (2 hours after it is ready): the money goes back, less only the share shown before ordering, from 0 to 50%.
- **Something ran out**: the shop removes it and that money goes back, or suggests a replacement. The buyer has to say yes.
- **The buyer left without giving a code**: the shop can record it. That pays nobody. After 48 hours of silence an independent person decides.
- **No network**: the page says "not sent" and "not paid" until it hears otherwise. A repeated tap or lost answer makes one order.
- **A cashier is removed mid-shift**: access ends at once, open payment requests stop, and someone else counts the drawer.
- **A used sale nobody finishes**: the money goes back 24 hours after the meeting time.
- **A returned item nobody claims on**: the deposit goes back after 48 hours.
- **A claim the renter disputes, or ignores**: an independent person decides.

## Proof

From the repository root. `T` stands for `node --disable-warning=ExperimentalWarning --test`, and `test/` for `community/neighborhood/test/`.

| Claim | Command |
|---|---|
| Shop, orders, counter, staff, drawer, bills, day report (19 tests) | `T test/accept/ps-merchant.test.mjs` |
| Used goods and rentals (12 tests) | `T test/accept/rent.test.mjs` |
| Three journeys, one browser per person, one of them in Spanish | `T test/browser/shop.browser.mjs` |

Every server test ends by recomputing stock, sales, refunds, tips, drawers and deposits from the stored rows. Two tests change rows by hand to show that those checks notice. The browser test reads a real QR picture, cuts the network during a payment, and checks accessibility rules and page width.

Measured on 23 December 2026 on a shared 4-core machine under heavy load, over local HTTP, with six buyers at once and 400 sales:

| | Middle | Slowest 5% start at |
|---|---|---|
| Place an order | 50 ms | 93 ms |
| Pay at the counter | 50 ms | 94 ms |

The day report for those 400 sales took 28 ms and matched the money record exactly ($2,260.00). Checking the whole record took 0.7 seconds. This is one process on one machine, not a forecast for a real service.

## What is simulated, and what is missing

- **Money and the counter terminal** are simulated, and the screen says so. Going live needs a licensed payment provider, the merchant's own verified account, and the permits and tax registration they need.
- **Tap tags (NFC)**: the page checks what the phone can really do and offers to write a tag only if it can. No tag, phone or reader was tested. QR, link and typed code do the same job without one.
- **Cash** is what staff write down. The app does not hold it or confirm it.
- **Delivery, shipping, printers and barcode scanners** are not built. Orders are for pickup.
- **Rentals** need local insurance and safety rules checked before real use.
- **On a shared phone**, the app may ask "is it you?" while a form is open. The form can then come up empty. The cause is in the shared page code (`web/kit.js`), so it is reported and not changed here.
