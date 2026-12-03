"""Unit tests for the pure settlement algorithm (no database needed)."""

import random

import pytest

from trips.settlement import (
    Transfer,
    UnbalancedLedgerError,
    apply_transfers,
    balances_from_obligations,
    minimize_transfers,
    naive_transfer_count,
    net_pairwise_debts,
    validate_balances,
)


def assert_settles(balances, transfers):
    """Every plan must zero out all balances using only positive transfers
    that go from debtors to creditors, in at most n - 1 steps."""
    after = apply_transfers(balances, transfers)
    assert all(v == 0 for v in after.values()), after
    non_zero = sum(1 for v in balances.values() if v != 0)
    assert len(transfers) <= max(non_zero - 1, 0)
    for t in transfers:
        assert t.amount > 0
        assert isinstance(t.amount, int)
        assert balances[t.debtor] < 0 < balances[t.creditor]
        assert t.debtor != t.creditor
    # Money in == money out.
    assert sum(t.amount for t in transfers) == sum(v for v in balances.values() if v > 0)


class TestMinimizeTransfers:
    def test_empty_group(self):
        assert minimize_transfers({}) == []

    def test_single_member_has_nothing_to_settle(self):
        assert minimize_transfers({"asha": 0}) == []

    def test_all_settled(self):
        assert minimize_transfers({"a": 0, "b": 0, "c": 0}) == []

    def test_two_people(self):
        assert minimize_transfers({"a": 500, "b": -500}) == [Transfer("b", "a", 500)]

    def test_one_creditor_many_debtors(self):
        balances = {"payer": 900, "x": -300, "y": -300, "z": -300}
        transfers = minimize_transfers(balances)
        assert len(transfers) == 3
        assert {t.creditor for t in transfers} == {"payer"}
        assert_settles(balances, transfers)

    def test_one_debtor_many_creditors(self):
        balances = {"a": 100, "b": 250, "c": -350}
        transfers = minimize_transfers(balances)
        assert transfers == [Transfer("c", "b", 250), Transfer("c", "a", 100)]

    def test_largest_debtor_pays_largest_creditor_first(self):
        balances = {"a": 1000, "b": 200, "c": -700, "d": -500}
        transfers = minimize_transfers(balances)
        assert transfers[0] == Transfer("c", "a", 700)
        assert_settles(balances, transfers)

    def test_chain_collapses(self):
        # a owes b 100 and b owes c 100 -> net: a -100, b 0, c +100 -> one transfer.
        balances = balances_from_obligations([("a", "b", 100), ("b", "c", 100)])
        assert minimize_transfers(balances) == [Transfer("a", "c", 100)]

    def test_exact_matches_settle_in_pairs(self):
        balances = {"a": 300, "b": -300, "c": 200, "d": -200}
        transfers = minimize_transfers(balances)
        assert len(transfers) == 2
        assert_settles(balances, transfers)

    def test_odd_paise_are_not_lost(self):
        # ₹100 split three ways leaves 1 paisa that must still be settled exactly.
        balances = {"payer": 6667, "b": -3334, "c": -3333}
        transfers = minimize_transfers(balances)
        assert sorted(t.amount for t in transfers) == [3333, 3334]
        assert_settles(balances, transfers)

    def test_single_paisa_balances(self):
        balances = {"a": 1, "b": -1, "c": 1, "d": -1}
        assert_settles(balances, minimize_transfers(balances))

    def test_deterministic_tie_breaking_uses_input_order(self):
        balances = {"a": 100, "b": 100, "c": -100, "d": -100}
        assert minimize_transfers(balances) == [Transfer("c", "a", 100), Transfer("d", "b", 100)]
        assert minimize_transfers(balances) == minimize_transfers(dict(balances))

    def test_does_not_mutate_input(self):
        balances = {"a": 100, "b": -100}
        snapshot = dict(balances)
        minimize_transfers(balances)
        assert balances == snapshot

    def test_works_with_integer_ids_and_large_amounts(self):
        balances = {1: 10**12, 2: -(10**12) + 1, 3: -1}
        assert_settles(balances, minimize_transfers(balances))

    def test_unbalanced_ledger_rejected(self):
        with pytest.raises(UnbalancedLedgerError):
            minimize_transfers({"a": 100, "b": -99})

    @pytest.mark.parametrize("bad", [10.5, "100", True, None])
    def test_non_integer_amounts_rejected(self, bad):
        with pytest.raises(TypeError):
            validate_balances({"a": bad, "b": 0})

    @pytest.mark.parametrize("seed", range(25))
    def test_large_random_groups_hold_invariants(self, seed):
        rng = random.Random(seed)
        size = rng.randint(2, 60)
        members = [f"m{i}" for i in range(size)]
        # Simulate real expenses so balances always sum to zero.
        obligations = []
        for _ in range(rng.randint(1, 200)):
            payer = rng.choice(members)
            for debtor in rng.sample(members, rng.randint(1, size)):
                obligations.append((debtor, payer, rng.randint(1, 500_000)))
        balances = balances_from_obligations(obligations)
        for m in members:
            balances.setdefault(m, 0)

        transfers = minimize_transfers(balances)
        assert sum(balances.values()) == 0
        assert_settles(balances, transfers)

    def test_greedy_is_a_heuristic_not_always_better_than_pairwise(self):
        # Documented limitation: two independent sub-groups can make greedy
        # cross between them. Pairwise needs 3 payments here, greedy uses 4.
        # The UI therefore only shows the "N instead of M" callout when N < M.
        obligations = [("x", "y", 3), ("p", "q", 2), ("p", "r", 2)]
        transfers = minimize_transfers(balances_from_obligations(obligations))
        assert naive_transfer_count(obligations) == 3
        assert len(transfers) == 4


class TestPairwiseAndNaiveCount:
    def test_pair_debts_net_against_each_other(self):
        assert net_pairwise_debts([("a", "b", 500), ("b", "a", 200)]) == {("a", "b"): 300}

    def test_reverse_direction_when_second_debt_is_larger(self):
        assert net_pairwise_debts([("a", "b", 200), ("b", "a", 500)]) == {("b", "a"): 300}

    def test_fully_cancelling_pair_is_dropped(self):
        assert net_pairwise_debts([("a", "b", 200), ("b", "a", 200)]) == {}

    def test_self_debts_and_zero_amounts_ignored(self):
        assert net_pairwise_debts([("a", "a", 999), ("a", "b", 0)]) == {}

    def test_naive_count_for_round_robin_dinners(self):
        # Four friends each pay for one dinner shared by all four:
        # every pair ends up with some debt -> up to 6 direct payments.
        people = ["a", "b", "c", "d"]
        amounts = {"a": 4000, "b": 8000, "c": 12000, "d": 16000}
        obligations = [(p, payer, amounts[payer] // 4) for payer in people for p in people if p != payer]
        assert naive_transfer_count(obligations) == 6
        balances = balances_from_obligations(obligations)
        assert len(minimize_transfers(balances)) <= 3

    def test_naive_count_empty(self):
        assert naive_transfer_count([]) == 0

    def test_balances_from_obligations_sum_to_zero(self):
        balances = balances_from_obligations([("a", "b", 10), ("c", "b", 5), ("b", "a", 3)])
        assert balances == {"a": -7, "b": 12, "c": -5}
        assert sum(balances.values()) == 0
