
class Parser:
    def __init__(self, tail_lines: int = 30) -> None:
        self.tail_lines = tail_lines

    @staticmethod
    def _is_failed(state_text: str) -> bool:
        return "fail" in state_text.strip().lower()

    def _format_log_lines(self, raw_log: str) -> List[str]:
        """Strip the .log path header and return the last N chronological log lines."""
        raw_lines = [line.strip() for line in raw_log.replace("\r\n", "\n").split("\n")]
        clean_lines = [line for line in raw_lines if line]

        # Drop the first line if it is just the .log file path
        if clean_lines and clean_lines[0].endswith(".log"):
            clean_lines = clean_lines[1:]

        # Keeps lines before, during, and after ERROR in exact chronological order
        return clean_lines[-self.tail_lines :] if len(clean_lines) > self.tail_lines else clean_lines

    @staticmethod
    def _find_detail_log_for_row(row: Tag, soup: BeautifulSoup, script_name: str) -> Optional[str]:
        """Locate the hidden detail log block for a SANBlaze test row."""
        # 1. Check Detail button onclick target ID
        detail_btn = row.find(["button", "input", "a"], string=re.compile(r"detail", re.I))
        if not detail_btn:
            detail_btn = row.find("input", attrs={"value": re.compile(r"detail", re.I)})

        if detail_btn and detail_btn.has_attr("onclick"):
            match = re.search(r"['\"]([A-Za-z0-9_\-:]+)['\"]", str(detail_btn["onclick"]))
            if match:
                target = soup.find(id=match.group(1))
                if target:
                    text = target.get_text("\n", strip=False).strip()
                    if text:
                        return text

        # 2. Check immediately following <tr> sibling (standard SANBlaze hidden detail row)
        next_tr = row.find_next_sibling("tr")
        if next_tr:
            text = next_tr.get_text("\n", strip=False).strip()
            if f"{script_name}.log" in text or "DETAIL:" in text or "ERROR:" in text:
                return text

        # 3. Fallback scan for any block containing '<script_name>.log'
        log_marker = f"{script_name}.log"
        for tag in soup.find_all(["pre", "td", "div"]):
            text = tag.get_text("\n", strip=False).strip()
            if log_marker in text and ("DETAIL:" in text or "ERROR:" in text):
                return text

        return None

    def extract_errors(
        self,
        html_path: Path,
        target_scripts: Set[str],
    ) -> Dict[str, List[str]]:
        """Extract last N log lines ONLY for scripts failed in both Excel and HTML."""
        if not html_path.exists():
            logger.warning("HTML report not found: %s", html_path)
            return {}

        if not target_scripts:
            return {}

        soup = BeautifulSoup(
            html_path.read_text(encoding="utf-8", errors="replace"),
            "html.parser",
        )
        extracted: Dict[str, List[str]] = {}

        for table in soup.find_all("table"):
            rows = table.find_all("tr")
            name_idx: Optional[int] = None
            state_idx: Optional[int] = None

            for tr in rows:
                cells = tr.find_all(["th", "td"], recursive=False)
                headers = [c.get_text(" ", strip=True).lower() for c in cells]

                if "name" in headers and "state" in headers:
                    name_idx = headers.index("name")
                    state_idx = headers.index("state")
                    continue

                if name_idx is None or state_idx is None or len(cells) <= max(name_idx, state_idx):
                    continue

                script_name = cells[name_idx].get_text(" ", strip=True)
                state_text = cells[state_idx].get_text(" ", strip=True)

                if script_name not in target_scripts or not self._is_failed(state_text):
                    continue

                raw_log = self._find_detail_log_for_row(tr, soup, script_name)
                if raw_log:
                    extracted[script_name] = self._format_log_lines(raw_log)
                else:
                    logger.warning(
                        "[%s] Matched failed script '%s', but could not locate detail log.",
                        html_path.name,
                        script_name,
                    )

        logger.info(
            "[%s] Matched %d / %d Excel failed script(s) in HTML.",
            html_path.name,
            len(extracted),
            len(target_scripts),
        )
        return extracted
