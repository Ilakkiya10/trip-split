"""Split maths and rounding (pure functions, no database)."""

import pytest

from trips.services.splits import (
    Item,
    SplitError,
    allocate_proportionally,
    split_equal,
    split_exact,
    split_itemised,
    split_shares,
)


class TestAllocateProportionally:
    def test_even_split(self):
        assert allocate_proportionally(900, [1, 1, 1]) == [300, 300, 300]

    def test_leftover_paise_go_to_earliest_on_ties(self):
        assert allocate_proportionally(100, [1, 1, 1]) == [34, 33, 33]
        assert allocate_proportionally(200, [1, 1, 1]) == [67, 67, 66]

    def test_largest_remainder_wins(self):
        # 10 * 1/6 = 1.67, 10 * 2/6 = 3.33, 10 * 3/6 = 5 -> leftover goes to the 1.67
        assert allocate_proportionally(10, [1, 2, 3]) == [2, 3, 5]

    def test_zero_weight_gets_nothing(self):
        assert allocate_proportionally(101, [0, 1]) == [0, 101]

    def test_zero_total(self):
        assert allocate_proportionally(0, [1, 2]) == [0, 0]

    @pytest.mark.parametrize("total", [1, 7, 99, 1001, 123457])
    @pytest.mark.parametrize("weights", [[1], [1, 1], [3, 1, 1], [7, 11, 13, 17]])
    def test_always_sums_to_total(self, total, weights):
        shares = allocate_proportionally(total, weights)
        assert sum(shares) == total
        # Nobody is off from their exact share by a whole paisa or more.
        for share, w in zip(shares, weights):
            assert abs(share - total * w / sum(weights)) < 1

    @pytest.mark.parametrize("weights", [[], [0, 0], [-1, 2]])
    def test_invalid_weights(self, weights):
        with pytest.raises(SplitError):
            allocate_proportionally(100, weights)


def test_split_equal():
    assert split_equal(1000, ["a", "b", "c"]) == {"a": 334, "b": 333, "c": 333}


def test_split_equal_rejects_duplicates():
    with pytest.raises(SplitError):
        split_equal(1000, ["a", "a"])


def test_split_shares():
    assert split_shares(9000, {"couple": 2, "single": 1}) == {"couple": 6000, "single": 3000}


def test_split_shares_requires_positive():
    with pytest.raises(SplitError):
        split_shares(100, {"a": 0, "b": 1})


def test_split_exact_must_match_total():
    assert split_exact(1000, {"a": 600, "b": 400}) == {"a": 600, "b": 400}
    with pytest.raises(SplitError, match="add up to 999"):
        split_exact(1000, {"a": 600, "b": 399})


class TestItemised:
    def test_items_and_proportional_charges(self):
        result = split_itemised(
            [Item(30000, ["a"]), Item(10000, ["b"]), Item(20000, ["a", "b"])],
            tax=3000,
            service_charge=0,
        )
        # Subtotals: a = 300 + 100 = 400, b = 100 + 100 = 200 -> tax 2:1
        assert result.subtotals == {"a": 40000, "b": 20000}
        assert result.charges == {"a": 2000, "b": 1000}
        assert result.owed == {"a": 42000, "b": 21000}
        assert result.amount == 63000

    def test_rounding_keeps_grand_total_exact(self):
        result = split_itemised([Item(100, ["a", "b", "c"]), Item(1, ["b"])], tax=7, service_charge=3)
        assert sum(result.owed.values()) == result.amount == 111

    def test_item_without_assignee_rejected(self):
        with pytest.raises(SplitError, match="assign"):
            split_itemised([Item(100, [], name="Dosa")])

    def test_charges_on_free_items_rejected(self):
        with pytest.raises(SplitError):
            split_itemised([Item(0, ["a"])], tax=10)

    def test_negative_charges_rejected(self):
        with pytest.raises(SplitError):
            split_itemised([Item(100, ["a"])], tax=-1)
