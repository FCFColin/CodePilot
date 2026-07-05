from codepilot.subagent.tracker import ActiveTracker


def test_begin_end():
    tracker = ActiveTracker()
    assert tracker.active_count == 0
    assert tracker.active == []

    done = tracker.begin("research")
    assert tracker.active_count == 1
    assert tracker.active_names == ["research"]

    done()
    assert tracker.active_count == 0


def test_multiple_runs():
    tracker = ActiveTracker()
    done1 = tracker.begin("a")
    done2 = tracker.begin("b")
    assert tracker.active_count == 2
    assert sorted(tracker.active_names) == ["a", "b"]

    done1()
    assert tracker.active_count == 1
    assert tracker.active_names == ["b"]

    done2()
    assert tracker.active_count == 0


def test_double_done_is_safe():
    tracker = ActiveTracker()
    done = tracker.begin("x")
    done()
    done()  # should not raise
    assert tracker.active_count == 0


def test_active_returns_copy():
    tracker = ActiveTracker()
    done = tracker.begin("test")
    active_snapshot = tracker.active
    assert len(active_snapshot) == 1
    done()
    # snapshot should be unchanged
    assert len(active_snapshot) == 1
