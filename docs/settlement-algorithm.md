# Settle up: the minimum cash-flow algorithm

TripSplit's **Settle up** screen answers one question: *what is the shortest
list of payments that leaves everybody square?* The code is in
[`backend/trips/settlement.py`](../backend/trips/settlement.py). It is a pure
Python module with no Django imports, and its unit tests are in
[`backend/trips/tests/test_settlement.py`](../backend/trips/tests/test_settlement.py).

## 1. From expenses to net balances

Every expense creates obligations: each person in the split owes the payer
their share. Recorded settlement payments count the other way. TripSplit then
reduces everything to one number per person:

```
net = (paid for expenses + settlement payments sent)
    − (share of expenses   + settlement payments received)
```

* `net > 0`: a **creditor**. The group owes them money.
* `net < 0`: a **debtor**. They owe the group money.
* The nets always add up to **exactly 0**. Money is stored as integer paise,
  so there is no floating-point drift, and `validate_balances` rejects any
  ledger where the sum is not zero.

After this step it no longer matters *who* paid for *what*. Only each person's
net position matters.

## 2. The greedy algorithm

```
creditors = max-heap of (amount owed to them)
debtors   = max-heap of (amount they owe)

while both heaps are non-empty:
    d = pop largest debtor
    c = pop largest creditor
    x = min(d.amount, c.amount)
    record transfer d → c of x
    push back whichever of d / c still has a remaining balance
```

Python's `heapq` is a min-heap, so amounts are stored negated. Each heap entry
is `(-amount, insertion_index, member)`. The index breaks ties
deterministically, so the same trip always gets the same plan, and member
objects never need to be compared with each other.

### Why it terminates in at most n − 1 transfers

Every iteration settles **at least one** person completely: the smaller side of
`min(d, c)` reaches zero and is not pushed back. With `n` non-zero balances,
the last transfer settles two people at once, because the sums match. So there
are at most `n − 1` transfers.

### Complexity

| Step                     | Cost                                   |
| ------------------------ | -------------------------------------- |
| Split into heaps         | O(n) (`heapify`)                        |
| Main loop                | ≤ n − 1 iterations × O(log n) heap ops |
| **Total time**           | **O(n log n)**                         |
| **Space**                | O(n) for heaps + result                |

The aggregation before it (`compute_balances`) runs four `SUM … GROUP BY`
queries, so it costs the same however many expenses a trip has.

## 3. Worked example

Four friends on a Goa trip (amounts in ₹):

| Expense       | Paid by | Amount | Split between          | Each owes |
| ------------- | ------- | -----: | ---------------------- | --------: |
| Villa         | Asha    |  8,000 | Asha, Kavya, Ravi, Meera |   2,000 |
| Dinner        | Kavya   |  2,400 | everyone               |       600 |
| Cab           | Ravi    |  1,200 | Asha, Ravi, Meera      |       400 |
| Boat trip     | Kavya   |  6,000 | everyone               |     1,500 |

**Net balances**

| Person | Paid   | Share  | Net         |
| ------ | -----: | -----: | ----------: |
| Asha   |  8,000 |  4,500 | **+3,500**  |
| Kavya  |  8,400 |  4,100 | **+4,300**  |
| Ravi   |  1,200 |  4,500 | **−3,300**  |
| Meera  |      0 |  4,500 | **−4,500**  |
| Total  |        |        | 0 ✔         |

**Greedy run**

| Step | Largest debtor | Largest creditor | Transfer             | Left over              |
| ---- | -------------- | ---------------- | -------------------- | ---------------------- |
| 1    | Meera 4,500    | Kavya 4,300      | Meera → Kavya 4,300  | Meera still owes 200   |
| 2    | Ravi 3,300     | Asha 3,500       | Ravi → Asha 3,300    | Asha still owed 200    |
| 3    | Meera 200      | Asha 200         | Meera → Asha 200     | everyone at 0 ✔        |

**3 transfers.**

### The baseline: "everyone pays each creditor directly"

Without optimisation, each pair of people settles their own net debt. Debts in
opposite directions within a pair cancel first (`net_pairwise_debts`):

| Pair            | Net debt |
| --------------- | -------: |
| Asha → Kavya    |      100 |
| Ravi → Asha     |    1,600 |
| Meera → Asha    |    2,000 |
| Ravi → Kavya    |    2,100 |
| Meera → Kavya   |    2,100 |
| Meera → Ravi    |      400 |

That is **6 payments**. The UI shows **"3 transfers instead of 6"**.

## 4. Edge cases covered by tests

* Empty trip, a single member, or everyone already at zero: no transfers.
* One creditor with many debtors, and the reverse.
* Chains (A owes B, B owes C) collapse to a single A → C payment.
* **Odd paise**: ₹100 split three ways gives 33.34 / 33.33 / 33.33. No paisa is
  lost, and transfers settle to exactly zero.
* Very large amounts (10¹² paise) stay exact because Python ints have no size limit.
* Unbalanced input or non-integer amounts raise errors instead of returning a
  wrong answer.
* **25 random groups** of up to 60 people built from realistic expenses. Each
  one checks these invariants: every balance ends at 0, every transfer is
  positive and goes from a debtor to a creditor, the money paid in equals the
  money paid out, and there are at most n − 1 transfers.

## 5. Limits worth knowing (good interview material)

* **The greedy plan is not always the true minimum.** The exact minimum is
  `n − k`, where `k` is the largest number of disjoint zero-sum subgroups.
  Finding `k` is NP-hard, because it is a set-partition problem. A bitmask DP
  over subsets solves it exactly in O(2ⁿ · n), which is fine for n ≤ ~15. That
  is a possible future upgrade for small groups.
* **Greedy can occasionally lose to the pairwise baseline.** With two
  independent sub-groups, greedy may match a debtor from one sub-group with a
  creditor from the other. A test documents this case: pairwise needs 3
  payments and greedy needs 4. The UI only shows the "N instead of M" callout
  when N < M, so it never over-claims.
* Rounding is handled **before** settlement. Splits use the largest-remainder
  method, so every balance is already an exact integer.
