"""parts.json 读写核心逻辑（被 TUI 复用，纯标准库）。"""

from __future__ import annotations

import copy
import datetime
import json
import os
import tempfile

DEFAULT_FIELDS = [
    "id", "lcsc", "brand", "mpn", "package", "name", "category",
    "qty", "used", "unit_price", "paid_unit", "paid_total",
    "location", "order_no", "order_date", "notes",
]
NUMERIC_INT_FIELDS = {"qty", "used"}
PRICE_FIELDS = {"unit_price", "paid_unit", "paid_total"}
UNDO_LIMIT = 30


class StoreError(Exception):
    pass


class Store:
    def __init__(self, path: str | os.PathLike[str]):
        self.path = os.path.abspath(str(path))
        with open(self.path, "r", encoding="utf-8") as f:
            self.data = json.load(f)
        if not isinstance(self.data, dict) or not isinstance(self.data.get("parts"), list):
            raise StoreError("数据文件格式不正确：顶层应为 {schema, updated_at, parts}")
        self.data.setdefault("schema", 1)
        self.data.setdefault("updated_at", "")
        self.fields = self._collect_fields()
        self.undo_stack: list[dict] = []

    def _collect_fields(self) -> list[str]:
        fields: list[str] = []
        for p in self.data["parts"]:
            for k in p.keys():
                if k not in fields:
                    fields.append(k)
        for k in DEFAULT_FIELDS:
            if k not in fields:
                fields.append(k)
        return fields

    @property
    def parts(self) -> list[dict]:
        return self.data["parts"]

    def by_id(self, pid: str) -> dict | None:
        for p in self.parts:
            if p.get("id") == pid:
                return p
        return None

    def next_id(self) -> str:
        max_n = 0
        for p in self.parts:
            pid = str(p.get("id", ""))
            if pid.startswith("P") and pid[1:].isdigit():
                max_n = max(max_n, int(pid[1:]))
        return f"P{max_n + 1:04d}"

    def categories(self) -> list[str]:
        return sorted({str(p.get("category", "")) for p in self.parts if p.get("category", "") != ""})

    def packages(self) -> list[str]:
        return sorted({str(p.get("package", "")) for p in self.parts if p.get("package", "") != ""})

    def filter_parts(
        self,
        keyword: str = "",
        category: str = "",
        package: str = "",
        stock: str = "",
    ) -> list[dict]:
        kw = keyword.strip().lower()
        res = []
        for p in self.parts:
            if category and str(p.get("category", "")) != category:
                continue
            if package and str(p.get("package", "")) != package:
                continue
            try:
                qty = int(p.get("qty", 0))
            except (TypeError, ValueError):
                qty = 0
            try:
                used = int(p.get("used", 0))
            except (TypeError, ValueError):
                used = 0
            if stock == "in" and qty - used <= 0:
                continue
            if stock == "out" and qty - used > 0:
                continue
            if kw:
                hay = " ".join(str(v) for v in p.values()).lower()
                if kw not in hay:
                    continue
            res.append(p)
        return res

    # ---------- 修改 ----------
    def snapshot(self) -> None:
        self.undo_stack.append(copy.deepcopy(self.data))
        if len(self.undo_stack) > UNDO_LIMIT:
            self.undo_stack.pop(0)

    def save(self) -> None:
        self.data["updated_at"] = datetime.date.today().isoformat()
        ordered = []
        for p in self.parts:
            item = {k: p.get(k, "" if k not in NUMERIC_INT_FIELDS else 0) for k in self.fields}
            for k in p:  # 保留可能存在的额外字段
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

    def undo(self) -> bool:
        if not self.undo_stack:
            return False
        self.data = self.undo_stack.pop()
        self.fields = self._collect_fields()
        self.save()
        return True

    def update_part(self, pid: str, changes: dict) -> None:
        p = self.by_id(pid)
        if p is None:
            raise StoreError(f"未找到条目 {pid}")
        self.snapshot()
        p.update(changes)
        self.save()

    def add_part(self, item: dict) -> None:
        if any(p.get("id") == item.get("id") for p in self.parts):
            raise StoreError(f"id 已存在：{item.get('id')}")
        self.snapshot()
        full = {k: item.get(k, "" if k not in NUMERIC_INT_FIELDS else 0) for k in self.fields}
        full["id"] = item["id"]
        self.parts.append(full)
        self.save()

    def delete_parts(self, ids: set[str]) -> int:
        ids = {i for i in ids if self.by_id(i) is not None}
        if not ids:
            return 0
        self.snapshot()
        self.parts[:] = [p for p in self.parts if p.get("id") not in ids]
        self.save()
        return len(ids)

    def batch_set(self, ids: set[str], field: str, value) -> int:
        if field == "id":
            raise StoreError("不能批量修改 id")
        if field not in self.fields:
            raise StoreError(f"字段不存在：{field}")
        targets = [p for p in self.parts if p.get("id") in ids]
        if not targets:
            return 0
        self.snapshot()
        for p in targets:
            p[field] = value
        self.save()
        return len(targets)

    def batch_adjust_qty(self, ids: set[str], delta: int) -> int:
        targets = [p for p in self.parts if p.get("id") in ids]
        if not targets:
            return 0
        self.snapshot()
        for p in targets:
            try:
                p["qty"] = int(p.get("qty", 0)) + delta
            except (TypeError, ValueError):
                p["qty"] = delta
        self.save()
        return len(targets)

    def reload(self) -> None:
        fresh = Store(self.path)
        self.data = fresh.data
        self.fields = fresh.fields
        self.undo_stack.clear()


def value_kind(field: str, parts: list[dict]) -> str:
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


def parse_value(field: str, raw: str, kind: str):
    if kind == "int":
        try:
            return int(raw.strip())
        except ValueError:
            raise StoreError(f"{field} 需要整数，收到：{raw!r}")
    if kind == "float":
        try:
            return float(raw.strip())
        except ValueError:
            raise StoreError(f"{field} 需要数字，收到：{raw!r}")
    return raw


def blank_item(fields: list[str], new_id: str) -> dict:
    item: dict = {}
    for k in fields:
        if k == "id":
            item[k] = new_id
        elif k in NUMERIC_INT_FIELDS:
            item[k] = 0
        elif k in PRICE_FIELDS:
            item[k] = 0.0
        else:
            item[k] = ""
    return item


if __name__ == "__main__":
    import sys

    print(
        "parts_store.py 是数据读写核心模块，不直接运行。\n"
        "请启动 TUI：uv run --project tools tools/parts_tui.py",
        file=sys.stderr,
    )
    raise SystemExit(1)
