#!/usr/bin/env python
"""编码智能体测试运行器 CLI。

用法：
  python test_complex/run.py --all              # 运行所有测试
  python test_complex/run.py T1 T3 T7           # 运行指定的测试
  python test_complex/run.py --list             # 列出测试
  python test_complex/run.py T1 --report        # 运行后打印详细报告
  python test_complex/run.py --clear            # 清空 output 目录
"""
import argparse
import json
import shutil
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from suite.tests import ALL_TESTS
from suite.runner import OUTPUT_DIR


def list_tests():
    print(f"{'名称':<6} {'超时':<6} 描述")
    print("-" * 80)
    for name in sorted(ALL_TESTS):
        t = ALL_TESTS[name]
        print(f"{name:<6} {t.timeout:<6}s {t.description}")


def run_single(name: str, report: bool = False) -> bool:
    test = ALL_TESTS.get(name)
    if not test:
        print(f"❌ 未知测试: {name}")
        return False

    print(f"\n{'='*60}")
    print(f"开始测试 {name}: {test.description}")
    print(f"{'='*60}")
    t0 = time.time()

    result = test.run()

    elapsed = time.time() - t0
    status = "✅" if result.passed else "❌"
    print(f"\n{status} {name} 完成 ({elapsed:.1f}s)")
    print(result.summary())

    # 保存到汇总报告
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    report_path = OUTPUT_DIR / "summary.jsonl"
    with open(report_path, "a", encoding="utf-8") as f:
        f.write(json.dumps(result.to_dict(), ensure_ascii=False) + "\n")

    return result.passed


def run_all(report: bool = False) -> int:
    results = {}
    passed = 0
    failed = 0

    for name in sorted(ALL_TESTS):
        ok = run_single(name, report)
        results[name] = ok
        if ok:
            passed += 1
        else:
            failed += 1

    print(f"\n{'='*60}")
    print(f"汇总: {passed}/{passed+failed} 通过 ({passed/(passed+failed)*100:.1f}%)")
    print(f"{'='*60}")
    for name, ok in results.items():
        print(f"  {'✅' if ok else '❌'} {name}: {ALL_TESTS[name].description}")
    return failed


def generate_report():
    """从 summary.jsonl 生成报告。"""
    report_path = OUTPUT_DIR / "summary.jsonl"
    if not report_path.exists():
        print("暂无测试结果。")
        return

    results = []
    with open(report_path, encoding="utf-8") as f:
        for line in f:
            if line.strip():
                results.append(json.loads(line))

    if not results:
        print("暂无测试结果。")
        return

    print(f"\n{'='*60}")
    print("测试报告")
    print(f"{'='*60}")
    passed = sum(1 for r in results if r["passed"])
    for r in results:
        status = "✅" if r["passed"] else "❌"
        print(f"\n{status} {r['test_name']} ({r['duration_s']}s, {r['tool_calls']} tool calls)")
        for c in r.get("checks", []):
            icon = "✅" if c["passed"] else "❌"
            print(f"  {icon} {c['name']}: {c['detail']}")
        if r.get("error"):
            print(f"  ⚠️  Error: {r['error']}")
    print(f"\n总计: {passed}/{len(results)} 通过 ({passed/len(results)*100:.1f}%)")


def main():
    parser = argparse.ArgumentParser(description="编码智能体测试运行器")
    parser.add_argument("tests", nargs="*", metavar="T1", help="要运行的测试名称")
    parser.add_argument("--all", action="store_true", help="运行所有测试")
    parser.add_argument("--list", action="store_true", help="列出所有测试")
    parser.add_argument("--report", action="store_true", help="显示测试报告")
    parser.add_argument("--clear", action="store_true", help="清空输出目录")

    args = parser.parse_args()

    if args.clear:
        if OUTPUT_DIR.exists():
            shutil.rmtree(OUTPUT_DIR)
            OUTPUT_DIR.mkdir(parents=True)
            print("✅ 输出目录已清空")
        return

    if args.list:
        list_tests()
        return

    if args.report:
        generate_report()
        return

    if args.all:
        sys.exit(run_all(args.report))
    elif args.tests:
        failed = 0
        for name in args.tests:
            if not run_single(name, args.report):
                failed += 1
        sys.exit(failed)
    else:
        parser.print_help()


if __name__ == "__main__":
    main()
