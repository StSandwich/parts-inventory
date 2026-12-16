#!/usr/bin/env python3
"""交互式管理 data/parts.json 的小工具（仅用 Python 标准库）。

用法：
    python3 scripts/manage_parts.py [数据文件路径]

默认读写仓库内的 data/parts.json。每次改动都会原子写入文件、
同步更新顶层 updated_at，并保留可撤销的历史快照。
"""

import copy
import datetime
import json
import os
import sys
import tempfile
import unicodedata

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_PATH = os.path.join(ROOT, "data", "parts.json")
UNDO_LIMIT = 30

DEFAULT_FIELDS = [
    "id", "lcsc", "brand", "mpn", "package", "name", "category",
    "qty", "used", "unit_price", "paid_unit", "paid_total",
    "location", "order_no", "order_date", "notes",
]
NUMERIC_INT_FIELDS = {"qty", "used"}


class Quit(Exception):
    pass


def ask(prompt):
    try:
        return input(prompt)
    except (EOFError, KeyboardInterrupt):
        print()
        raise Quit


def confirm(prompt):
    ans = ask(f"{prompt} [y/N] ").strip().lower()
    return ans in ("y", "yes")


def disp_width(text):
    w = 0
    for ch in text:
        w += 2 if unicodedata.east_asian_width(ch) in ("W", "F") else 1
    return w


def pad(text, width):
    text = str(text)
    return text + " " * max(0, width - disp_width(text))


def truncate(text, width):
    text = str(text)
    if disp_width(text) <= width:
        return text
    out = ""
    for ch in text:
        if disp_width(out + ch) > width - 1:
            break
        out += ch
    return out + "~"


def parse_id_list(text):
    """解析 P0001,P0002 或 P0001-P0004 形式的 id 列表。"""
    ids = []
    for token in text.replace(",", " ").replace("，", " ").split():
        if "-" in token and token.upper().startswith("P") and token.count("-") == 1:
            a, b = token.upper().split("-")
            if not (a.startswith("P") and b.startswith("P") and a[1:].isdigit() and b[1:].isdigit()):
                raise ValueError(f"无法解析 id 范围：{token}")
            lo, hi = int(a[1:]), int(b[1:])
            if lo > hi:
                lo, hi = hi, lo
            ids.extend(f"P{n:04d}" for n in range(lo, hi + 1))
        else:
            token = token.upper()
            if not token.startswith("P") or not token[1:].isdigit():
                raise ValueError(f"无法解析 id：{token}")
            ids.append(f"P{int(token[1:]):04d}")
    seen = []
    for i in ids:
        if i not in seen:
            seen.append(i)
    return seen


class Store:
    def __init__(self, path):
        self.path = os.path.abspath(path)
        with open(self.path, "r", encoding="utf-8") as f:
            self.data = json.load(f)
        if not isinstance(self.data, dict) or not isinstance(self.data.get("parts"), list):
            raise SystemExit("数据文件格式不正确：顶层应为 {schema, updated_at, parts}")
        self.data.setdefault("schema", 1)
        self.data.setdefault("updated_at", "")
        self.fields = self._collect_fields()
        self.undo_stack = []

    def _collect_fields(self):
        fields = []
        for p in self.data["parts"]:
            for k in p.keys():
                if k not in fields:
                    fields.append(k)
        for k in DEFAULT_FIELDS:
            if k not in fields:
                fields.append(k)
        return fields

    @property
    def parts(self):
        return self.data["parts"]

    # ---------- 查询 ----------
    def by_id(self, pid):
        for p in self.parts:
            if p.get("id") == pid:
                return p
        return None

    def next_id(self):
        max_n = 0
        for p in self.parts:
            pid = str(p.get("id", ""))
            if pid.startswith("P") and pid[1:].isdigit():
                max_n = max(max_n, int(pid[1:]))
        return f"P{max_n + 1:04d}"

    def filter_parts(self, keyword="", category="", package="", pid=""):
        kw = keyword.strip().lower()
        res = []
        for p in self.parts:
            if pid and p.get("id") != pid:
                continue
            if category and str(p.get("category", "")) != category:
                continue
            if package and str(p.get("package", "")) != package:
                continue
            if kw:
                hay = " ".join(str(v) for v in p.values()).lower()
                if kw not in hay:
                    continue
            res.append(p)
        return res

    def categories(self):
        return sorted({str(p.get("category", "")) for p in self.parts if p.get("category") != ""})

    # ---------- 修改 ----------
    def snapshot(self):
        self.undo_stack.append(copy.deepcopy(self.data))
        if len(self.undo_stack) > UNDO_LIMIT:
            self.undo_stack.pop(0)

    def save(self):
        self.data["updated_at"] = datetime.date.today().isoformat()
        # 按统一字段顺序整理每条记录（保持已有取值）
        ordered = []
        for p in self.parts:
            item = {k: p.get(k, "" if k not in NUMERIC_INT_FIELDS else 0) for k in self.fields}
            for k in p:  # 保留可能存在的额外字段在末尾
                if k not in item:
                    item[k] = p[k]
            ordered.append(item)
        self.data["parts"] = ordered
        directory = os.path.dirname(self.path) or "."
        fd, tmp = tempfile.mkstemp(prefix=".parts-", suffix=".tmp", dir=directory)
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as f:
                json.dump(self.data, f, ensure_ascii=False, indent=2)
                f.write("\n")
            os.replace(tmp, self.path)
        except BaseException:
            try:
                os.unlink(tmp)
            except OSError:
                pass
            raise

    def undo(self):
        if not self.undo_stack:
            return False
        self.data = self.undo_stack.pop()
        self.fields = self._collect_fields()
        self.save()
        return True


# ---------- 显示 ----------
def show_table(parts, max_name=36):
    if not parts:
        print("  （无匹配条目）")
        return
    cols = [
        ("id", 6), ("category", 10), ("package", 12), ("qty", 5),
        ("used", 5), ("location", 10), ("lcsc", 10), ("name", max_name),
    ]
    header = "  ".join(pad(title, width) for title, width in cols)
    print(header)
    print("-" * disp_width(header))
    for p in parts:
        row = []
        for key, width in cols:
            val = p.get(key, "")
            if isinstance(val, float) and val.is_integer():
                val = int(val)
            if key == "name":
                val = truncate(str(val), width)
            row.append(pad(val, width))
        print("  ".join(row).rstrip())


def show_detail(p):
    print(f"\n--- {p.get('id', '')} ---")
    for k in p:
        print(f"  {k:12} = {p[k]!r}")


# ---------- 字段值解析 ----------
def value_kind(field, parts):
    """根据现有数据推断字段类型：int / float / str。"""
    if field in NUMERIC_INT_FIELDS:
        return "int"
    kinds = set()
    for p in parts:
        if field not in p:
            continue
        v = p[field]
        if isinstance(v, bool):
            kinds.add("str")
        elif isinstance(v, int):
            kinds.add("int")
        elif isinstance(v, float):
            kinds.add("float")
    if kinds == {"int"} or kinds == {"float"}:
        return kinds.pop()
    if kinds:
        return "float" if "float" in kinds else "int"
    return "str"


def parse_value(field, raw, kind):
    if kind == "int":
        try:
            return int(raw.strip())
        except ValueError:
            raise ValueError(f"字段 {field} 需要整数，收到：{raw!r}")
    if kind == "float":
        try:
            return float(raw.strip())
        except ValueError:
            raise ValueError(f"字段 {field} 需要数字，收到：{raw!r}")
    return raw


# ---------- 交互命令 ----------
def cmd_list(store):
    print("\n== 列表 / 搜索 ==")
    keyword = ask("关键词（回车=全部，匹配所有字段）：")
    keyword = keyword.strip()
    cat = ""
    if not keyword:
        cats = store.categories()
        if cats:
            print("分类：" + " / ".join(cats))
            cat = ask("分类（回车=全部）：").strip()
    pkg = "" if keyword else ask("封装（回车=全部）：").strip()
    res = store.filter_parts(keyword=keyword, category=cat, package=pkg)
    print(f"\n共 {len(res)} 条 / 全部 {len(store.parts)} 条")
    show_table(res)


def cmd_delete(store):
    print("\n== 删除条目 ==")
    print("输入要删除的 id，例如：P0002 P0003 或 P0002-P0004")
    print("输入 /关键词 可先搜索再按 id 删除")
    raw = ask("> ").strip()
    if not raw:
        return
    if raw.startswith("/"):
        res = store.filter_parts(keyword=raw[1:])
        print(f"\n匹配 {len(res)} 条：")
        show_table(res)
        raw = ask("要删除的 id（留空取消）：").strip()
        if not raw:
            return
    try:
        ids = parse_id_list(raw)
    except ValueError as e:
        print(f"✗ {e}")
        return
    existing = [store.by_id(i) for i in ids]
    found = [p for p in existing if p]
    missing = [i for i, p in zip(ids, existing) if not p]
    if missing:
        print("未找到：" + " ".join(missing))
    if not found:
        print("没有可删除的条目。")
        return
    print(f"\n将删除 {len(found)} 条：")
    show_table(found)
    if not confirm("确认删除？"):
        print("已取消。")
        return
    store.snapshot()
    del_ids = {p["id"] for p in found}
    store.parts[:] = [p for p in store.parts if p.get("id") not in del_ids]
    store.save()
    print(f"✓ 已删除 {len(found)} 条，剩余 {len(store.parts)} 条（已保存，可撤销）。")


def cmd_edit(store):
    print("\n== 编辑条目 ==")
    pid = ask("条目 id（如 P0001，留空取消）：").strip().upper()
    if not pid:
        return
    p = store.by_id(pid)
    if not p:
        print(f"✗ 未找到 {pid}")
        return
    show_detail(p)
    field = ask("要修改的字段名（留空取消）：").strip()
    if not field:
        return
    if field not in p:
        print(f"✗ 字段 {field} 不存在。可用字段：{', '.join(p.keys())}")
        return
    if field == "id":
        print("✗ 不要直接修改 id，避免与其它条目冲突。")
        return
    kind = value_kind(field, store.parts)
    cur = p[field]
    new_raw = ask(f"新值（当前 {cur!r}，留空取消）：")
    if new_raw == "":
        return
    try:
        new_value = parse_value(field, new_raw, kind)
    except ValueError as e:
        print(f"✗ {e}")
        return
    print(f"{pid}.{field}: {cur!r} -> {new_value!r}")
    if not confirm("确认修改？"):
        print("已取消。")
        return
    store.snapshot()
    p[field] = new_value
    store.save()
    print("✓ 已保存（可撤销）。")


def cmd_batch(store):
    print("\n== 批量修改 / 按条件删除 ==")
    keyword = ask("关键词（回车=不限）：").strip()
    cats = store.categories()
    if cats:
        print("分类：" + " / ".join(cats))
    category = ask("分类（回车=不限）：").strip()
    package = ask("封装（回车=不限）：").strip()
    target_id = ask("指定 id（回车=不限）：").strip().upper()
    res = store.filter_parts(keyword=keyword, category=category, package=package, pid=target_id)
    print(f"\n匹配 {len(res)} 条：")
    show_table(res)
    if not res:
        return
    print("\n操作：")
    print("  1) 批量设置字段值")
    print("  2) 批量增减 qty")
    print("  3) 批量删除")
    print("  0) 取消")
    op = ask("选择操作 [0-3]：").strip()
    if op == "0" or op == "":
        return
    if op == "1":
        field = ask("要设置的字段名：").strip()
        if not field or field == "id" or field not in store.fields:
            print("✗ 字段无效。")
            return
        kind = value_kind(field, store.parts)
        raw = ask(f"新值（{kind}）：")
        try:
            val = parse_value(field, raw, kind)
        except ValueError as e:
            print(f"✗ {e}")
            return
        if not confirm(f"将 {len(res)} 条的 {field} 设为 {val!r}，确认？"):
            print("已取消。")
            return
        store.snapshot()
        for p in res:
            p[field] = val
        store.save()
        print(f"✓ 已更新 {len(res)} 条（可撤销）。")
    elif op == "2":
        raw = ask("qty 增减量（如 +50 或 -10）：").strip()
        try:
            delta = int(raw)
        except ValueError:
            print("✗ 需要整数。")
            return
        if not confirm(f"将 {len(res)} 条的 qty 调整 {delta:+d}，确认？"):
            print("已取消。")
            return
        store.snapshot()
        for p in res:
            try:
                p["qty"] = int(p.get("qty", 0)) + delta
            except (TypeError, ValueError):
                p["qty"] = delta
        store.save()
        print(f"✓ 已调整 {len(res)} 条（可撤销）。")
    elif op == "3":
        if not confirm(f"确认删除这 {len(res)} 条？"):
            print("已取消。")
            return
        ids = {p.get("id") for p in res}
        store.snapshot()
        store.parts[:] = [p for p in store.parts if p.get("id") not in ids]
        store.save()
        print(f"✓ 已删除 {len(res)} 条，剩余 {len(store.parts)} 条（可撤销）。")
    else:
        print("无效操作。")


def cmd_add(store):
    print("\n== 新增条目 ==")
    new_id = store.next_id()
    print(f"自动编号：{new_id}")
    template_id = ask("复制现有条目作为模板（输入 id，回车=空白模板）：").strip().upper()
    base = {}
    if template_id:
        tpl = store.by_id(template_id)
        if not tpl:
            print(f"✗ 未找到 {template_id}")
            return
        base = copy.deepcopy(tpl)
        show_detail(base)
    else:
        for k in store.fields:
            if k in NUMERIC_INT_FIELDS:
                base[k] = 0
            elif k in ("unit_price", "paid_unit", "paid_total"):
                base[k] = 0.0
            else:
                base[k] = ""
        base["qty"] = 0
        base["used"] = 0
    base["id"] = new_id
    print("\n逐项填写（回车保留默认值；输入 - 清空字符串字段）：")
    item = {"id": new_id}
    for k in store.fields:
        if k == "id":
            continue
        default = base.get(k, 0 if k in NUMERIC_INT_FIELDS else "")
        while True:
            raw = ask(f"{k} [{default!r}]: ")
            if raw == "":
                val = default
                break
            if raw == "-" and value_kind(k, [base]) == "str":
                val = ""
                break
            try:
                val = parse_value(k, raw, value_kind(k, [base]))
                break
            except ValueError as e:
                print(f"  ✗ {e}")
        item[k] = val
    print("\n即将新增：")
    show_detail(item)
    if not confirm("确认添加？"):
        print("已取消。")
        return
    store.snapshot()
    store.parts.append(item)
    store.save()
    print(f"✓ 已添加 {new_id}（可撤销）。")


def cmd_undo(store):
    if store.undo():
        print(f"✓ 已撤销，当前共 {len(store.parts)} 条（已保存）。")
    else:
        print("没有可撤销的操作。")


def print_menu(store):
    print("\n" + "=" * 52)
    cats = {}
    for p in store.parts:
        c = p.get("category", "") or "(未分类)"
        cats[c] = cats.get(c, 0) + 1
    summary = "  ".join(f"{c}:{n}" for c, n in sorted(cats.items()))
    print(f"parts.json  |  {len(store.parts)} 条  |  updated_at={store.data.get('updated_at', '')}")
    if summary:
        print(f"分类：{summary}")
    print(f"数据文件：{store.path}")
    print("-" * 52)
    print("  1) 列表 / 搜索")
    print("  2) 删除条目")
    print("  3) 编辑条目字段")
    print("  4) 批量修改 / 按条件删除")
    print("  5) 新增条目")
    print("  6) 撤销上一步" + (f"（可撤销 {len(store.undo_stack)} 步）" if store.undo_stack else ""))
    print("  0) 退出")
    print("=" * 52)


def main():
    path = sys.argv[1] if len(sys.argv) > 1 else DEFAULT_PATH
    if not os.path.isfile(path):
        print(f"✗ 找不到数据文件：{path}")
        return 1
    store = Store(path)
    print(f"已加载 {store.path}（{len(store.parts)} 条）")
    actions = {
        "1": cmd_list,
        "2": cmd_delete,
        "3": cmd_edit,
        "4": cmd_batch,
        "5": cmd_add,
        "6": cmd_undo,
    }
    try:
        while True:
            print_menu(store)
            cmd = ask("请选择> ").strip()
            if cmd in ("0", "q", "quit", "exit"):
                break
            action = actions.get(cmd)
            if not action:
                print("无效选项。")
                continue
            try:
                action(store)
            except ValueError as e:
                print(f"✗ {e}")
    except Quit:
        pass
    print("\n已退出，数据已随时保存。")
    return 0


if __name__ == "__main__":
    sys.exit(main())
