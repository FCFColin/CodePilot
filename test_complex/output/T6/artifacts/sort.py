"""
快速排序 - 优化版
- 三数取中 pivot 选择，避免最坏 O(n²)
- 小数组（≤16）切换为插入排序，减少递归开销
- 三路分区，高效处理大量重复元素
"""

import random


def quicksort(arr):
    """对列表原地快速排序"""
    _quick_sort(arr, 0, len(arr) - 1)
    return arr


def _quick_sort(arr, low, high):
    while low < high:
        # 小数组用插入排序
        if high - low < 16:
            _insertion_sort(arr, low, high)
            return

        lt, gt = _three_way_partition(arr, low, high)
        # 先处理较小的一段，控制递归深度
        if lt - low < high - gt:
            _quick_sort(arr, low, lt - 1)
            low = gt + 1
        else:
            _quick_sort(arr, gt + 1, high)
            high = lt - 1


def _three_way_partition(arr, low, high):
    """
    三路分区 (Dutch National Flag)
    返回 (lt, gt)，使得:
      arr[low..lt-1] < pivot
      arr[lt..gt]   == pivot
      arr[gt+1..high] > pivot
    """
    # 三数取中，选 pivot
    mid = (low + high) // 2
    _order_three(arr, low, mid, high)
    # 把 pivot 换到 low 位置，保证三路分区正确
    arr[low], arr[mid] = arr[mid], arr[low]
    pivot = arr[low]

    i, lt, gt = low + 1, low, high
    while i <= gt:
        if arr[i] < pivot:
            arr[lt], arr[i] = arr[i], arr[lt]
            lt += 1
            i += 1
        elif arr[i] > pivot:
            arr[i], arr[gt] = arr[gt], arr[i]
            gt -= 1
        else:
            i += 1

    return lt, gt


def _order_three(arr, i, j, k):
    """保证 arr[i] <= arr[j] <= arr[k]"""
    if arr[i] > arr[j]:
        arr[i], arr[j] = arr[j], arr[i]
    if arr[j] > arr[k]:
        arr[j], arr[k] = arr[k], arr[j]
    if arr[i] > arr[j]:
        arr[i], arr[j] = arr[j], arr[i]


def _insertion_sort(arr, low, high):
    """原地插入排序，适合小数组"""
    for i in range(low + 1, high + 1):
        key = arr[i]
        j = i - 1
        while j >= low and arr[j] > key:
            arr[j + 1] = arr[j]
            j -= 1
        arr[j + 1] = key


# ── 测试 ──
if __name__ == "__main__":
    import time

    # 随机大数组
    data = [random.randint(0, 100000) for _ in range(100_000)]
    arr = data.copy()

    t0 = time.perf_counter()
    quicksort(arr)
    t1 = time.perf_counter()

    assert arr == sorted(data), "排序结果错误！"
    print(f"✅ 排序正确 | 10万个元素耗时: {t1 - t0:.4f}s")

    # 重复元素测试
    dup = [random.randint(0, 5) for _ in range(50_000)]
    t0 = time.perf_counter()
    quicksort(dup)
    t1 = time.perf_counter()
    assert dup == sorted(dup), "重复元素排序错误！"
    print(f"✅ 重复元素 | 5万个元素耗时: {t1 - t0:.4f}s")
