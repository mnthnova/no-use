import json
import logging
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import openpyxl
from openpyxl.worksheet.worksheet import Worksheet

logging.basicConfig(
    level=logging.INFO,
    format="%(levelname)s | %(message)s",
)
logger = logging.getLogger(__name__)


# =============================================================================
# 1. EXCEL <-> HTML 1-TO-1 MAPPING
# =============================================================================
@dataclass
class ReportMapping:
    excel_path: str
    html_path: str
    output_json: Optional[str] = None  # Defaults to <excel_stem>.json if omitted


REPORT_MAPPINGS: List[ReportMapping] = [
    ReportMapping(
        excel_path="",
        html_path="",
        output_json="",
    ),
    ReportMapping(
        excel_path="",
        html_path="",
        output_json="",
    ),
]


# =============================================================================
# 2. EXCEL PARSER
# =============================================================================
class ExcelFailureParser:
    COLUMN_PATTERNS: Dict[str, List[str]] = {
        "script_name": ["test script", "script name", "test case", "script"],
        "status": ["status", "result"],
        "excel_error_description": ["error description", "error desc", "error"],
        "comments": ["comment", "remark", "note"],
        "conclusion": ["conclusion", "root cause", "category", "issue type"],
    }

    EXCLUDED_SHEET_KEYWORDS: Tuple[str, ...] = ("summary",)

    def __init__(self, max_header_scan_rows: int = 15) -> None:
        self.max_header_scan_rows = max_header_scan_rows

    @staticmethod
    def _normalize_text(value: Any) -> str:
        if value is None:
            return ""
        text = str(value).replace("\r\n", "\n").replace("\r", "\n")
        lines = [line.strip() for line in text.split("\n")]
        return "\n".join(line for line in lines if line).strip()

    @staticmethod
    def _normalize_header(value: Any) -> str:
        if value is None:
            return ""
        return re.sub(r"\s+", " ", str(value).strip().lower())

    @staticmethod
    def _clean_script_name(value: Any) -> str:
        if value is None:
            return ""
        return re.sub(r"[\r\n]+", "", str(value)).strip()

    def _should_skip_sheet(self, sheet_name: str) -> bool:
        lower_name = sheet_name.strip().lower()
        return any(kw in lower_name for kw in self.EXCLUDED_SHEET_KEYWORDS)

    @staticmethod
    def _build_merged_cell_map(ws: Worksheet) -> Dict[Tuple[int, int], Any]:
        merged_map: Dict[Tuple[int, int], Any] = {}
        for cell_range in ws.merged_cells.ranges:
            top_left = ws.cell(cell_range.min_row, cell_range.min_col).value
            for r in range(cell_range.min_row, cell_range.max_row + 1):
                for c in range(cell_range.min_col, cell_range.max_col + 1):
                    merged_map[(r, c)] = top_left
        return merged_map

    @staticmethod
    def _get_cell_value(
        ws: Worksheet,
        row: int,
        col: int,
        merged_map: Dict[Tuple[int, int], Any],
    ) -> Any:
        return merged_map.get((row, col), ws.cell(row, col).value)

    def _match_field(self, header_text: str) -> Optional[str]:
        if not header_text:
            return None
        for field, patterns in self.COLUMN_PATTERNS.items():
            if any(p in header_text for p in patterns):
                return field
        return None

    def _detect_header_and_columns(
        self,
        ws: Worksheet,
        merged_map: Dict[Tuple[int, int], Any],
    ) -> Tuple[Optional[int], Dict[str, int]]:
        max_row = min(ws.max_row, self.max_header_scan_rows)
        for row_idx in range(1, max_row + 1):
            col_map: Dict[str, int] = {}
            for col_idx in range(1, ws.max_column + 1):
                raw_val = self._get_cell_value(ws, row_idx, col_idx, merged_map)
                field = self._match_field(self._normalize_header(raw_val))
                if field and field not in col_map:
                    col_map[field] = col_idx

            if "script_name" in col_map and "status" in col_map:
                return row_idx, col_map

        return None, {}

    @staticmethod
    def _is_failed(status_text: str) -> bool:
        return "fail" in status_text.strip().lower()

    def parse(self, excel_path: Path) -> Dict[str, Dict[str, Dict[str, Optional[str]]]]:
        if not excel_path.exists():
            raise FileNotFoundError(f"Excel file not found: {excel_path}")

        wb = openpyxl.load_workbook(excel_path, data_only=True, read_only=False)
        parsed_sheets: Dict[str, Dict[str, Dict[str, Optional[str]]]] = {}

        try:
            for sheet_name in wb.sheetnames:
                if self._should_skip_sheet(sheet_name):
                    logger.info("[%s] Skipping summary sheet: '%s'", excel_path.name, sheet_name)
                    continue

                ws = wb[sheet_name]
                merged_map = self._build_merged_cell_map(ws)
                header_row, col_map = self._detect_header_and_columns(ws, merged_map)

                if header_row is None:
                    logger.warning(
                        "[%s] Skipping sheet '%s': no valid table headers found.",
                        excel_path.name,
                        sheet_name,
                    )
                    continue

                sheet_data: Dict[str, Dict[str, Optional[str]]] = {}

                for row_idx in range(header_row + 1, ws.max_row + 1):
                    script_name = self._clean_script_name(
                        self._get_cell_value(ws, row_idx, col_map["script_name"], merged_map)
                    )
                    status = self._normalize_text(
                        self._get_cell_value(ws, row_idx, col_map["status"], merged_map)
                    )

                    if not script_name or not self._is_failed(status):
                        continue

                    excel_err = (
                        self._normalize_text(
                            self._get_cell_value(
                                ws, row_idx, col_map["excel_error_description"], merged_map
                            )
                        )
                        if "excel_error_description" in col_map
                        else ""
                    )
                    comments = (
                        self._normalize_text(
                            self._get_cell_value(ws, row_idx, col_map["comments"], merged_map)
                        )
                        if "comments" in col_map
                        else ""
                    )
                    conclusion = (
                        self._normalize_text(
                            self._get_cell_value(ws, row_idx, col_map["conclusion"], merged_map)
                        )
                        if "conclusion" in col_map
                        else ""
                    )

                    key = script_name
                    dup_idx = 2
                    while key in sheet_data:
                        key = f"{script_name}__dup{dup_idx}"
                        dup_idx += 1

                    sheet_data[key] = {
                        "status": status,
                        "excel_error_description": excel_err,
                        "html_error_description": None,
                        "comments": comments,
                        "conclusion": conclusion,
                    }

                if sheet_data:
                    parsed_sheets[sheet_name] = sheet_data
                    logger.info(
                        "[%s] Sheet '%s': extracted %d failed script(s).",
                        excel_path.name,
                        sheet_name,
                        len(sheet_data),
                    )
                else:
                    logger.info("[%s] Sheet '%s': 0 failed scripts.", excel_path.name, sheet_name)
        finally:
            wb.close()

        return parsed_sheets


# =============================================================================
# 3. HTML PARSER HOOK (FILL IN ONCE HTML STRUCTURE IS READY)
# =============================================================================
class HtmlReportParser:
    def extract_errors(self, html_path: Path) -> Dict[str, str]:
        """Return {script_name: html_error_description} from the mapped HTML report."""
        if not html_path.exists():
            logger.warning("HTML report not found: %s", html_path)
            return {}

        logger.info("HTML parser hook ready for: %s", html_path.name)
        return {}


# =============================================================================
# 4. PIPELINE ORCHESTRATOR
# =============================================================================
class FailureExtractionPipeline:
    def __init__(
        self,
        excel_parser: Optional[ExcelFailureParser] = None,
        html_parser: Optional[HtmlReportParser] = None,
    ) -> None:
        self.excel_parser = excel_parser or ExcelFailureParser()
        self.html_parser = html_parser or HtmlReportParser()

    def process_mapping(self, mapping: ReportMapping) -> Optional[Path]:
        excel_path = Path(mapping.excel_path)
        html_path = Path(mapping.html_path)

        try:
            data = self.excel_parser.parse(excel_path)
        except Exception as exc:
            logger.error("Failed to parse '%s': %s", excel_path, exc)
            return None

        html_errors = self.html_parser.extract_errors(html_path)

        if html_errors:
            for scripts in data.values():
                for script_key, entry in scripts.items():
                    base_script = re.sub(r"__dup\d+$", "", script_key)
                    if base_script in html_errors:
                        entry["html_error_description"] = html_errors[base_script]

        output_path = (
            Path(mapping.output_json)
            if mapping.output_json
            else excel_path.with_suffix(".json")
        )
        output_path.parent.mkdir(parents=True, exist_ok=True)

        with output_path.open("w", encoding="utf-8") as f:
            json.dump(data, f, indent=2, ensure_ascii=False)

        logger.info("Saved JSON -> %s", output_path)
        return output_path

    def run_all(self, mappings: List[ReportMapping]) -> None:
        for mapping in mappings:
            self.process_mapping(mapping)


if __name__ == "__main__":
    pipeline = FailureExtractionPipeline()
    pipeline.run_all(REPORT_MAPPINGS)
