from __future__ import annotations

import pytest

from codepilot.cost.tracker import CostTracker, estimate_cost

_FIXED_TIMESTAMP = 12345.0


class TestEstimateCost:
    def test_known_model_returns_correct_cost(self) -> None:
        cost = estimate_cost("deepseek-chat", 1_000_000, 500_000)
        assert cost == pytest.approx(0.27 + 0.55, rel=1e-3)

    def test_unknown_model_uses_default_price(self) -> None:
        cost = estimate_cost("unknown-model", 1_000_000, 500_000)
        assert cost == pytest.approx(0.50 + 1.00, rel=1e-3)

    def test_zero_tokens_cost_zero(self) -> None:
        cost = estimate_cost("gpt-4o", 0, 0)
        assert cost == 0.0

    def test_large_token_count(self) -> None:
        cost = estimate_cost("claude-sonnet-4-20250514", 10_000_000, 2_000_000)
        assert cost == pytest.approx(30.0 + 30.0, rel=1e-3)

    def test_price_table_coverage(self) -> None:
        for model in ("deepseek-chat", "deepseek-reasoner", "gpt-4o", "gpt-4o-mini"):
            assert estimate_cost(model, 1, 1) > 0


class TestCostTrackerRecord:
    def test_record_usage_adds_record(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("gpt-4o", 100, 50)
        assert len(tracker.records) == 1
        assert tracker.records[0].model == "gpt-4o"
        assert tracker.records[0].input_tokens == 100
        assert tracker.records[0].output_tokens == 50

    def test_get_last_usage_empty_returns_none(self) -> None:
        tracker = CostTracker()
        assert tracker.get_last_usage() is None

    def test_get_last_usage_returns_latest(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("a", 1, 1)
        tracker.record_usage("b", 2, 2)
        last = tracker.get_last_usage()
        assert last is not None
        assert last.model == "b"


class TestCostTrackerSessionTotals:
    def test_empty_tracker_returns_zeros(self) -> None:
        tracker = CostTracker()
        totals = tracker.get_session_totals()
        assert totals["total_input"] == 0
        assert totals["total_output"] == 0
        assert totals["total_cost"] == 0.0
        assert totals["num_calls"] == 0
        assert totals["by_model"] == {}

    def test_single_model_accumulation(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("gpt-4o", 1_000_000, 500_000)
        tracker.record_usage("gpt-4o", 500_000, 250_000)
        totals = tracker.get_session_totals()
        assert totals["total_input"] == 1_500_000
        assert totals["total_output"] == 750_000
        assert totals["num_calls"] == 2
        assert totals["by_model"]["gpt-4o"]["input"] == 1_500_000

    def test_multi_model_grouping(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("gpt-4o", 100, 50)
        tracker.record_usage("claude-sonnet-4-20250514", 200, 100)
        totals = tracker.get_session_totals()
        assert set(totals["by_model"].keys()) == {"gpt-4o", "claude-sonnet-4-20250514"}
        assert totals["total_cost"] > 0

    def test_timestamp_passthrough(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("gpt-4o", 1, 1, timestamp=_FIXED_TIMESTAMP)
        assert tracker.records[0].timestamp == _FIXED_TIMESTAMP


class TestCostTrackerFormatReport:
    def test_format_report_empty(self) -> None:
        tracker = CostTracker()
        report = tracker.format_report()
        assert "Session Cost Estimate" in report
        assert "Session total" in report
        assert "Total calls: 0" in report

    def test_format_report_with_data(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("gpt-4o", 1_000_000, 500_000)
        report = tracker.format_report()
        assert "Last call:" in report
        assert "gpt-4o" in report
        assert "By model:" in report
        assert "$" in report

    def test_format_report_multi_model(self) -> None:
        tracker = CostTracker()
        tracker.record_usage("gpt-4o", 100, 50)
        tracker.record_usage("deepseek-chat", 200, 100)
        report = tracker.format_report()
        assert "By model:" in report
        assert "gpt-4o" in report
        assert "deepseek-chat" in report
