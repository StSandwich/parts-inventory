#!/usr/bin/env python3
"""元件库存交互式 TUI（Textual）。

运行：
    uv run --project tools tools/parts_tui.py [数据文件路径]
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

from textual import on
from textual.app import App, ComposeResult
from textual.binding import Binding
from textual.containers import Container, Horizontal, VerticalScroll
from textual.screen import ModalScreen
from textual.widgets import (
    Button,
    DataTable,
    Footer,
    Header,
    Input,
    Label,
    Select,
    Static,
)

sys.path.insert(0, str(Path(__file__).resolve().parent))
from parts_store import (  # noqa: E402
    NUMERIC_INT_FIELDS,
    PRICE_FIELDS,
    Store,
    StoreError,
    blank_item,
    parse_value,
    value_kind,
)

DEFAULT_PATH = Path(__file__).resolve().parent.parent / "data" / "parts.json"

FIELD_LABELS = {
    "id": "编号",
    "lcsc": "LCSC 编号",
    "brand": "品牌",
    "mpn": "型号 MPN",
    "package": "封装",
    "name": "名称",
    "category": "分类",
    "qty": "数量",
    "used": "已用",
    "unit_price": "单价",
    "paid_unit": "实付单价",
    "paid_total": "实付合计",
    "location": "位置",
    "order_no": "订单号",
    "order_date": "下单日期",
    "notes": "备注",
}


def field_label(field: str) -> str:
    label = FIELD_LABELS.get(field)
    return f"{label} ({field})" if label else field


class ConfirmModal(ModalScreen[bool]):
    BINDINGS = [
        Binding("escape", "cancel", "取消", show=False),
        Binding("n", "cancel", "取消", show=False),
        Binding("y", "confirm", "确认", show=False),
    ]

    def __init__(self, title: str, message: str, confirm_label: str = "确认", danger: bool = True):
        super().__init__()
        self.title_text = title
        self.message = message
        self.confirm_label = confirm_label
        self.danger = danger

    def compose(self) -> ComposeResult:
        yield Container(
            Static(self.title_text, id="confirm-title"),
            Static(self.message, id="confirm-message"),
            Horizontal(
                Button("取消 (Esc)", id="cancel"),
                Button(self.confirm_label, id="confirm", variant="error" if self.danger else "primary"),
                id="confirm-buttons",
            ),
            id="confirm-dialog",
        )

    def on_mount(self) -> None:
        self.query_one("#cancel", Button).focus()

    @on(Button.Pressed, "#cancel")
    def _cancel(self) -> None:
        self.dismiss(False)

    @on(Button.Pressed, "#confirm")
    def _confirm(self) -> None:
        self.dismiss(True)

    def action_cancel(self) -> None:
        self.dismiss(False)

    def action_confirm(self) -> None:
        self.dismiss(True)


class PartFormModal(ModalScreen[dict | None]):
    BINDINGS = [Binding("escape", "cancel", "取消", show=False)]

    def __init__(self, fields: list[str], part: dict, is_new: bool, kinds: dict[str, str], subtitle: str = ""):
        super().__init__()
        self.fields = [f for f in fields if f != "id"]
        self.part = part
        self.is_new = is_new
        self.kinds = kinds
        self.subtitle = subtitle

    def compose(self) -> ComposeResult:
        title = "新增条目" if self.is_new else "编辑条目"
        rows = []
        for field in self.fields:
            value = self.part.get(field, "")
            kind = self.kinds.get(field, "str")
            hint = {"int": "整数", "float": "数字"}.get(kind, "")
            label_text = field_label(field) + (f" · {hint}" if hint else "")
            rows.append(
                Horizontal(
                    Label(label_text, classes="field-label"),
                    Input(value=str(value), id=f"field-{field}", classes="field-input"),
                    classes="field-row",
                )
            )
        yield Container(
            Static(f"{title}  ·  {self.part.get('id', '')}", id="form-title"),
            Static(self.subtitle or "回车保存，Esc 取消；字符串字段可留空。", classes="hint"),
            VerticalScroll(*rows, id="form-scroll"),
            Static("", id="form-error"),
            Horizontal(
                Button("取消 (Esc)", id="cancel"),
                Button("保存", id="save", variant="primary"),
                id="form-buttons",
            ),
            id="form-dialog",
        )

    def on_mount(self) -> None:
        inputs = list(self.query(".field-input"))
        if inputs:
            inputs[0].focus()

    @on(Button.Pressed, "#cancel")
    def action_cancel(self) -> None:
        self.dismiss(None)

    @on(Button.Pressed, "#save")
    def _save(self) -> None:
        self._collect()

    @on(Input.Submitted)
    def _on_submit(self, event: Input.Submitted) -> None:
        event.stop()
        self._collect()

    def _collect(self) -> None:
        result: dict = {}
        errors: list[str] = []
        for field in self.fields:
            raw = self.query_one(f"#field-{field}", Input).value
            kind = self.kinds.get(field, "str")
            if kind != "str" and raw.strip() == "":
                errors.append(f"{FIELD_LABELS.get(field, field)} 不能为空，需要{('整数' if kind == 'int' else '数字')}")
                continue
            try:
                result[field] = parse_value(field, raw, kind)
            except StoreError as e:
                errors.append(str(e))
        error_box = self.query_one("#form-error", Static)
        if errors:
            error_box.update("✗ " + "；".join(errors))
            return
        self.dismiss(result)


class BatchSetModal(ModalScreen[tuple[str, object] | None]):
    BINDINGS = [Binding("escape", "cancel", "取消", show=False)]

    def __init__(self, fields: list[str], parts: list[dict], kinds: dict[str, str], count: int):
        super().__init__()
        self.fields = [f for f in fields if f != "id"]
        self.parts = parts
        self.kinds = kinds
        self.count = count
        self._field = self.fields[0] if self.fields else ""

    def compose(self) -> ComposeResult:
        options = []
        for f in self.fields:
            kind = self.kinds.get(f, "str")
            hint = {"int": "整数", "float": "数字"}.get(kind, "文本")
            options.append((f"{field_label(f)} · {hint}", f))
        yield Container(
            Static(f"批量设置字段（{self.count} 条）", id="form-title"),
            Static("选择要修改的字段并输入新值。", classes="hint"),
            Label("字段", classes="field-label"),
            Select(options, value=self.fields[0] if self.fields else Select.BLANK, id="batch-field", allow_blank=False),
            Label(self._value_label(), id="batch-value-label", classes="field-label"),
            Input(placeholder="新值", id="batch-value"),
            Static("", id="form-error"),
            Horizontal(
                Button("取消 (Esc)", id="cancel"),
                Button("应用", id="save", variant="primary"),
                id="form-buttons",
            ),
            id="batch-dialog",
        )

    def _value_label(self) -> str:
        kind = self.kinds.get(self._field, "str")
        return {"int": "新值（整数）", "float": "新值（数字）"}.get(kind, "新值（文本）")

    @on(Select.Changed, "#batch-field")
    def _field_changed(self, event: Select.Changed) -> None:
        if event.value is not Select.BLANK and event.value:
            self._field = str(event.value)
            self.query_one("#batch-value-label", Label).update(self._value_label())

    def on_mount(self) -> None:
        self.query_one("#batch-value", Input).focus()

    @on(Button.Pressed, "#cancel")
    def action_cancel(self) -> None:
        self.dismiss(None)

    @on(Button.Pressed, "#save")
    def _save(self) -> None:
        self._collect()

    @on(Input.Submitted, "#batch-value")
    def _submit(self) -> None:
        self._collect()

    def _collect(self) -> None:
        if not self._field:
            self.dismiss(None)
            return
        raw = self.query_one("#batch-value", Input).value
        kind = self.kinds.get(self._field, "str")
        error_box = self.query_one("#form-error", Static)
        if kind != "str" and raw.strip() == "":
            error_box.update(f"✗ {FIELD_LABELS.get(self._field, self._field)} 不能为空")
            return
        try:
            value = parse_value(self._field, raw, kind)
        except StoreError as e:
            error_box.update(f"✗ {e}")
            return
        self.dismiss((self._field, value))


class QtyModal(ModalScreen[dict | None]):
    BINDINGS = [Binding("escape", "cancel", "取消", show=False)]

    def __init__(self, count: int, title: str):
        super().__init__()
        self.count_text = title.format(n=count)

    def compose(self) -> ComposeResult:
        yield Container(
            Static(self.count_text, id="form-title"),
            Static("输入增减量（如 +50、-10），或输入 =200 直接设为该值。", classes="hint"),
            Input(placeholder="+50 / -10 / =200", id="qty-input"),
            Static("", id="form-error"),
            Horizontal(
                Button("取消 (Esc)", id="cancel"),
                Button("应用", id="save", variant="primary"),
                id="form-buttons",
            ),
            id="qty-dialog",
        )

    def on_mount(self) -> None:
        self.query_one("#qty-input", Input).focus()

    @on(Button.Pressed, "#cancel")
    def action_cancel(self) -> None:
        self.dismiss(None)

    @on(Button.Pressed, "#save")
    def _save(self) -> None:
        self._collect()

    @on(Input.Submitted, "#qty-input")
    def _submit(self) -> None:
        self._collect()

    def _collect(self) -> None:
        raw = self.query_one("#qty-input", Input).value.strip()
        error_box = self.query_one("#form-error", Static)
        if not raw:
            error_box.update("✗ 请输入增减量或 =目标值")
            return
        try:
            if raw.startswith("="):
                self.dismiss({"mode": "set", "value": int(raw[1:].strip())})
            else:
                self.dismiss({"mode": "delta", "value": int(raw)})
        except ValueError:
            error_box.update(f"✗ 无法解析：{raw!r}，示例：+50、-10、=200")


class PartsTui(App[None]):
    TITLE = "元件库存管理"
    SUB_TITLE = "data/parts.json"
    CSS = """
    Screen {
        background: $surface;
    }
    #toolbar {
        height: auto;
        padding: 1 2 1 2;
        background: $panel;
        border-bottom: solid $primary;
    }
    #search {
        width: 1fr;
        margin-right: 1;
    }
    #category-filter, #package-filter, #stock-filter {
        width: 20;
        margin-right: 1;
    }
    #summary {
        height: auto;
        padding: 0 2;
        color: $text-muted;
    }
    #table {
        height: 1fr;
        margin: 0 1;
        border: round $primary;
    }
    #detail {
        height: auto;
        padding: 1 2;
        background: $panel;
        color: $text;
    }
    #selection-bar {
        height: auto;
        padding: 0 2 1 2;
        background: $boost;
        align-vertical: middle;
    }
    #selection-bar.hidden {
        display: none;
    }
    #selection-info {
        width: 1fr;
        padding-top: 1;
        color: $accent;
        text-style: bold;
    }
    #selection-bar Button {
        margin-left: 1;
    }
    #empty-hint {
        display: none;
    }

    ConfirmModal, PartFormModal, BatchSetModal, QtyModal {
        align: center middle;
        background: $background 60%;
    }
    #confirm-dialog, #form-dialog, #batch-dialog, #qty-dialog {
        width: 80;
        max-width: 96%;
        background: $surface;
        border: thick $primary;
        padding: 1 2;
        height: auto;
    }
    #form-dialog {
        height: 86%;
    }
    #batch-dialog, #qty-dialog {
        height: auto;
    }
    #confirm-dialog {
        width: 60;
    }
    #confirm-title, #form-title {
        text-style: bold;
        color: $primary;
        margin-bottom: 1;
    }
    #confirm-message {
        margin-bottom: 1;
    }
    #confirm-buttons, #form-buttons {
        height: auto;
        align-horizontal: right;
        margin-top: 1;
    }
    #confirm-buttons Button, #form-buttons Button {
        margin-left: 1;
    }
    .hint {
        color: $text-muted;
        margin-bottom: 1;
        height: auto;
    }
    #form-scroll {
        height: 1fr;
        border-top: solid $primary 30%;
        border-bottom: solid $primary 30%;
        padding: 0 1;
    }
    .field-row {
        height: auto;
        margin-bottom: 0;
    }
    .field-label {
        width: 24;
        padding-top: 1;
        color: $text-muted;
        height: auto;
    }
    .field-input {
        width: 1fr;
    }
    #form-error {
        color: $error;
        height: auto;
        min-height: 1;
        margin-top: 1;
    }
    """
    BINDINGS = [
        Binding("slash", "focus_search", "搜索", show=True),
        Binding("a", "add", "新增"),
        Binding("e", "edit", "编辑"),
        Binding("d", "delete", "删除"),
        Binding("t", "adjust_qty", "数量"),
        Binding("space", "toggle_select", "多选"),
        Binding("b", "batch_set", "批量设置"),
        Binding("u", "undo", "撤销"),
        Binding("r", "reload", "重载"),
        Binding("escape", "clear", "清除", show=False),
        Binding("q", "quit_app", "退出"),
    ]

    def __init__(self, data_path: Path):
        super().__init__()
        self.store = Store(data_path)
        self.selected_ids: set[str] = set()
        self.visible_parts: list[dict] = []
        self._ui_ready = False

    # ---------- 布局 ----------
    def compose(self) -> ComposeResult:
        yield Header(show_clock=True)
        yield Horizontal(
            Input(placeholder="搜索名称 / MPN / LCSC / 备注…  ( / 聚焦)", id="search"),
            Select([("全部分类", "")], value="", id="category-filter", allow_blank=False),
            Select([("全部封装", "")], value="", id="package-filter", allow_blank=False),
            Select([
                ("全部库存", ""),
                ("有可用库存", "in"),
                ("无可用库存", "out"),
            ], value="", id="stock-filter", allow_blank=False),
            id="toolbar",
        )
        yield Static("", id="summary")
        yield DataTable(id="table", cursor_type="row", zebra_stripes=True)
        yield Static("", id="detail")
        yield Horizontal(
            Static("", id="selection-info"),
            Button("调整数量", id="sel-qty"),
            Button("批量设置", id="sel-batch"),
            Button("删除", id="sel-delete", variant="error"),
            Button("取消选择", id="sel-clear"),
            id="selection-bar",
        )
        yield Footer()

    def on_mount(self) -> None:
        table = self.query_one("#table", DataTable)
        table.add_column("选", key="sel", width=3)
        table.add_column("ID", key="id", width=7)
        table.add_column("分类", key="category", width=10)
        table.add_column("封装", key="package", width=13)
        table.add_column("数量", key="qty", width=6)
        table.add_column("已用", key="used", width=5)
        table.add_column("可用", key="avail", width=5)
        table.add_column("位置", key="location", width=10)
        table.add_column("LCSC", key="lcsc", width=12)
        table.add_column("名称", key="name", width=36)
        self._sync_filter_options()
        self._ui_ready = True
        self.refresh_table()
        table.focus()

    # ---------- 筛选 ----------
    def _sync_filter_options(self) -> None:
        cat_sel = self.query_one("#category-filter", Select)
        pkg_sel = self.query_one("#package-filter", Select)
        cat_val = cat_sel.value if cat_sel.value else ""
        pkg_val = pkg_sel.value if pkg_sel.value else ""
        cat_options = [("全部分类", "")] + [(c, c) for c in self.store.categories()]
        pkg_options = [("全部封装", "")] + [(p, p) for p in self.store.packages()]
        cat_sel.set_options(cat_options)
        pkg_sel.set_options(pkg_options)
        cat_sel.value = cat_val if any(v == cat_val for _, v in cat_options) else ""
        pkg_sel.value = pkg_val if any(v == pkg_val for _, v in pkg_options) else ""

    def _current_filters(self) -> tuple[str, str, str, str]:
        search = self.query_one("#search", Input).value
        category = self.query_one("#category-filter", Select).value
        package = self.query_one("#package-filter", Select).value
        stock = self.query_one("#stock-filter", Select).value
        return (
            search or "",
            "" if category is Select.BLANK else str(category or ""),
            "" if package is Select.BLANK else str(package or ""),
            "" if stock is Select.BLANK else str(stock or ""),
        )

    @on(Input.Changed, "#search")
    def _search_changed(self) -> None:
        if self._ui_ready:
            self.refresh_table()

    @on(Select.Changed)
    def _filter_changed(self, event: Select.Changed) -> None:
        if self._ui_ready and event.select.id in ("category-filter", "package-filter", "stock-filter"):
            self.refresh_table()

    # ---------- 刷新界面 ----------
    def refresh_table(self) -> None:
        table = self.query_one("#table", DataTable)
        keyword, category, package, stock = self._current_filters()
        self.visible_parts = self.store.filter_parts(keyword, category, package, stock)

        # 清除已不存在的选中项
        existing_ids = {p.get("id") for p in self.store.parts}
        self.selected_ids &= existing_ids

        table.clear()
        for p in self.visible_parts:
            pid = str(p.get("id", ""))
            try:
                qty = int(p.get("qty", 0))
            except (TypeError, ValueError):
                qty = 0
            try:
                used = int(p.get("used", 0))
            except (TypeError, ValueError):
                used = 0
            marker = "●" if pid in self.selected_ids else ""
            table.add_row(
                marker,
                pid,
                str(p.get("category", "")),
                str(p.get("package", "")),
                str(qty),
                str(used),
                str(qty - used),
                str(p.get("location", "")),
                str(p.get("lcsc", "")),
                str(p.get("name", "")),
                key=pid,
            )

        if self.visible_parts:
            try:
                table.move_cursor(row=0, animate=False)
            except Exception:
                pass
            self._update_detail()
        else:
            self.query_one("#detail", Static).update("没有匹配的条目 · 按 Esc 清除搜索/筛选条件")

        self._update_summary()
        self._update_selection_bar()

    def _update_summary(self) -> None:
        matches = len(self.visible_parts)
        total = len(self.store.parts)
        updated = self.store.data.get("updated_at", "")
        parts = [f"显示 {matches} / 共 {total} 条", f"数据更新于 {updated}"]
        if self.selected_ids:
            parts.append(f"已选 {len(self.selected_ids)} 条")
        if any(self._current_filters()):
            parts.append("已筛选")
        self.query_one("#summary", Static).update("  ·  ".join(parts))

    def _update_selection_bar(self) -> None:
        bar = self.query_one("#selection-bar", Horizontal)
        has_sel = bool(self.selected_ids)
        bar.set_class(not has_sel, "hidden")
        self.query_one("#selection-info", Static).update(f"已选 {len(self.selected_ids)} 条")

    def _current_part(self) -> dict | None:
        if not self.visible_parts:
            return None
        table = self.query_one("#table", DataTable)
        row = table.cursor_row
        if 0 <= row < len(self.visible_parts):
            return self.visible_parts[row]
        return None

    def _target_ids(self) -> list[str]:
        """有勾选则返回勾选项，否则返回当前光标行。"""
        if self.selected_ids:
            return [p["id"] for p in self.store.parts if p.get("id") in self.selected_ids]
        part = self._current_part()
        return [str(part["id"])] if part and part.get("id") else []

    def _update_detail(self) -> None:
        part = self._current_part()
        detail = self.query_one("#detail", Static)
        if not part:
            detail.update("")
            return
        bits = [f"#{part.get('id', '')}"]
        for key in ("brand", "mpn", "lcsc", "package", "category"):
            val = part.get(key, "")
            if val != "":
                bits.append(str(val))
        for key in ("unit_price", "paid_total"):
            val = part.get(key, "")
            if val not in ("", 0, 0.0):
                bits.append(f"{key}={val}")
        for key in ("order_no", "order_date", "location", "notes"):
            val = part.get(key, "")
            if val != "":
                bits.append(f"{key}: {val}")
        detail.update("  ·  ".join(bits))

    # ---------- DataTable 事件 ----------
    @on(DataTable.RowHighlighted, "#table")
    def _row_highlighted(self, event: DataTable.RowHighlighted) -> None:
        if self._ui_ready:
            self._update_detail()

    @on(DataTable.RowSelected, "#table")
    def _row_selected(self, event: DataTable.RowSelected) -> None:
        pid = event.row_key.value
        if pid:
            self.action_edit(pid=str(pid))

    # ---------- 按钮 ----------
    @on(Button.Pressed, "#sel-qty")
    def _btn_qty(self) -> None:
        self.action_adjust_qty()

    @on(Button.Pressed, "#sel-batch")
    def _btn_batch(self) -> None:
        self.action_batch_set()

    @on(Button.Pressed, "#sel-delete")
    def _btn_delete(self) -> None:
        self.action_delete()

    @on(Button.Pressed, "#sel-clear")
    def _btn_clear(self) -> None:
        self.selected_ids.clear()
        self.refresh_table()

    # ---------- 动作 ----------
    def _focus_table(self) -> None:
        try:
            self.query_one("#table", DataTable).focus()
        except Exception:
            pass

    def action_focus_search(self) -> None:
        self.query_one("#search", Input).focus()

    def action_clear(self) -> None:
        search = self.query_one("#search", Input)
        if self.selected_ids:
            self.selected_ids.clear()
            self.refresh_table()
        elif search.value or any(self._current_filters()[1:]):
            search.value = ""
            for sel_id in ("#category-filter", "#package-filter", "#stock-filter"):
                self.query_one(sel_id, Select).value = ""
            self.refresh_table()
        self._focus_table()

    def action_toggle_select(self) -> None:
        part = self._current_part()
        if not part:
            self.notify("当前没有可选择的条目", severity="warning")
            return
        pid = str(part["id"])
        if pid in self.selected_ids:
            self.selected_ids.remove(pid)
        else:
            self.selected_ids.add(pid)
        row = self.query_one("#table", DataTable).cursor_row
        self.refresh_table()
        try:
            self.query_one("#table", DataTable).move_cursor(row=min(row, len(self.visible_parts) - 1), animate=False)
        except Exception:
            pass

    def _kinds(self) -> dict[str, str]:
        return {f: value_kind(f, self.store.parts) for f in self.store.fields}

    def action_add(self) -> None:
        new_id = self.store.next_id()
        item = blank_item(self.store.fields, new_id)
        modal = PartFormModal(
            self.store.fields,
            item,
            is_new=True,
            kinds=self._kinds(),
            subtitle=f"将自动分配编号 {new_id}。回车保存，Esc 取消。",
        )
        self.push_screen(modal, lambda result: self._handle_new_result(result, new_id))

    def _handle_new_result(self, result: dict | None, new_id: str) -> None:
        if result is None:
            return
        item = dict(result)
        item["id"] = new_id
        try:
            self.store.add_part(item)
        except StoreError as e:
            self.notify(f"新增失败：{e}", severity="error")
            return
        self.selected_ids.clear()
        self._sync_filter_options()
        self.refresh_table()
        self._select_row_by_id(new_id)
        self.notify(f"已新增 {new_id}", title="保存成功")

    def action_edit(self, pid: str | None = None) -> None:
        if pid is None:
            ids = self._target_ids()
            if not ids:
                self.notify("请先选择要编辑的条目", severity="warning")
                return
            if len(ids) > 1:
                self.notify("编辑仅针对单条，请取消多选或使用批量设置", severity="warning")
                return
            pid = ids[0]
        part = self.store.by_id(pid)
        if part is None:
            self.notify(f"未找到条目 {pid}", severity="error")
            return
        modal = PartFormModal(self.store.fields, part, is_new=False, kinds=self._kinds(), subtitle=f"编号 {pid}。回车保存，Esc 取消。")
        self.push_screen(modal, lambda result: self._handle_edit_result(pid, result))

    def _handle_edit_result(self, pid: str, result: dict | None) -> None:
        if result is None:
            return
        part = self.store.by_id(pid)
        if part is None:
            self.notify(f"条目 {pid} 已不存在", severity="error")
            return
        changes = {k: v for k, v in result.items() if part.get(k) != v}
        if not changes:
            return
        try:
            self.store.update_part(pid, changes)
        except StoreError as e:
            self.notify(f"保存失败：{e}", severity="error")
            return
        self._sync_filter_options()
        self.refresh_table()
        self._select_row_by_id(pid)
        self.notify(f"已更新 {pid}（{', '.join(changes)}）", title="保存成功")

    def action_delete(self) -> None:
        ids = self._target_ids()
        if not ids:
            self.notify("请先选择要删除的条目", severity="warning")
            return
        if len(ids) == 1:
            part = self.store.by_id(ids[0])
            desc = f"#{ids[0]} {part.get('name', '')}" if part else f"#{ids[0]}"
        else:
            desc = f"选中的 {len(ids)} 条（{', '.join(ids[:5])}{'…' if len(ids) > 5 else ''}）"
        self.push_screen(
            ConfirmModal("删除条目", f"确定删除 {desc}？\n删除后可用「撤销 (u)」恢复。", confirm_label="删除"),
            lambda ok: self._handle_delete_result(ids, ok),
        )

    def _handle_delete_result(self, ids: list[str], ok: bool | None) -> None:
        if not ok:
            return
        try:
            count = self.store.delete_parts(set(ids))
        except StoreError as e:
            self.notify(f"删除失败：{e}", severity="error")
            return
        self.selected_ids -= set(ids)
        self._sync_filter_options()
        self.refresh_table()
        self.notify(f"已删除 {count} 条（可按 u 撤销）", title="删除成功")

    def action_adjust_qty(self) -> None:
        ids = self._target_ids()
        if not ids:
            self.notify("请先选择要调整数量的条目", severity="warning")
            return
        title = "调整数量 · {n} 条"
        self.push_screen(QtyModal(len(ids), title), lambda result: self._handle_qty_result(ids, result))

    def _handle_qty_result(self, ids: list[str], result: dict | None) -> None:
        if not result:
            return
        try:
            if result["mode"] == "set":
                count = self.store.batch_set(set(ids), "qty", int(result["value"]))
                msg = f"已将 {count} 条数量设为 {result['value']}"
            else:
                delta = int(result["value"])
                count = self.store.batch_adjust_qty(set(ids), delta)
                msg = f"已将 {count} 条数量调整 {delta:+d}"
        except StoreError as e:
            self.notify(f"调整失败：{e}", severity="error")
            return
        self.refresh_table()
        self.notify(msg + "（可按 u 撤销）", title="已保存")

    def action_batch_set(self) -> None:
        ids = self._target_ids()
        if not ids:
            self.notify("请先用 Space 勾选要批量修改的条目", severity="warning")
            return
        if not self.selected_ids:
            self.notify("批量设置前请先用 Space 勾选条目", severity="warning")
            return
        modal = BatchSetModal(self.store.fields, self.store.parts, self._kinds(), len(ids))
        self.push_screen(modal, lambda result: self._handle_batch_result(ids, result))

    def _handle_batch_result(self, ids: list[str], result: tuple[str, object] | None) -> None:
        if not result:
            return
        field, value = result
        try:
            count = self.store.batch_set(set(ids), field, value)
        except StoreError as e:
            self.notify(f"批量设置失败：{e}", severity="error")
            return
        self._sync_filter_options()
        self.refresh_table()
        self.notify(f"已将 {count} 条的 {field} 设为 {value!r}（可按 u 撤销）", title="已保存")

    def action_undo(self) -> None:
        if not self.store.undo():
            self.notify("没有可撤销的操作", severity="warning")
            return
        self._sync_filter_options()
        self.refresh_table()
        self.notify("已撤销上一步修改", title="撤销成功")

    def action_reload(self) -> None:
        try:
            self.store.reload()
        except Exception as e:
            self.notify(f"重载失败：{e}", severity="error")
            return
        self.selected_ids.clear()
        self._sync_filter_options()
        self.refresh_table()
        self.notify("已从磁盘重新加载数据")

    def action_quit_app(self) -> None:
        self.exit()

    def _select_row_by_id(self, pid: str) -> None:
        for idx, p in enumerate(self.visible_parts):
            if p.get("id") == pid:
                try:
                    self.query_one("#table", DataTable).move_cursor(row=idx, animate=False)
                except Exception:
                    pass
                self._update_detail()
                return


def main() -> None:
    parser = argparse.ArgumentParser(description="元件库存交互式 TUI")
    parser.add_argument("path", nargs="?", default=str(DEFAULT_PATH), help="parts.json 路径（默认 data/parts.json）")
    args = parser.parse_args()
    path = Path(args.path)
    if not path.exists():
        print(f"找不到数据文件：{path}", file=sys.stderr)
        raise SystemExit(1)
    PartsTui(path).run()


if __name__ == "__main__":
    main()
