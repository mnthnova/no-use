
def _parse_partition_sheet(
        self, ws: Worksheet, part: PartitionSpec, force_full_scan: bool = False
    ) -> None:
        grid = self._build_unmerged_grid(ws)
        num_rows = len(grid)
        anchor_row = None if force_full_scan else self._resolve_anchor_row(part.table_start_cell, num_rows)

        start_row = 0
        if anchor_row is not None:
            self._log.debug(
                "Sheet '%s': Jumping directly to Partition Header Value at '%s' (row %d).",
                part.sheet_name,
                part.table_start_cell,
                anchor_row + 1,
            )
            start_row = anchor_row

        fields_before = len(part.fields)
        r = start_row
        current_section = "Payload"

        while r < num_rows:
            row = grid[r]
            norm_cells = [self._norm_header(c) for c in row]

            if not any(norm_cells):
                r += 1
                continue

            non_empty = [self._clean_text(c) for c in row if self._clean_text(c)]
            if len(non_empty) == 1 and not self._is_table_header(norm_cells):
                current_section = non_empty[0]
                r += 1
                continue

            # 1. Partition Header Value table (DWORD | Bit | Description/Value)
            if self._is_dword_header(norm_cells):
                r = self._parse_dword_table(grid, r, part, current_section)
                continue

            # 2. Data / Entry Field tables (Description | Size | Start | End | Value or range)
            if self._is_field_offset_header(norm_cells):
                r = self._parse_field_offset_table(grid, r, part, current_section)
                continue

            r += 1

        # Auto-fallback: if cell anchor yielded 0 fields, scan from row 0
        if anchor_row is not None and len(part.fields) == fields_before:
            self._log.warning(
                "Sheet '%s': Anchor '%s' found no fields; falling back to full dynamic scan.",
                part.sheet_name,
                part.table_start_cell,
            )
            part.header_size_bytes = 0
            self._parse_partition_sheet(ws, part, force_full_scan=True)

    @staticmethod
    def _is_field_offset_header(norm_cells: List[str]) -> bool:
        """Strictly matches only data/entry field tables; ignores unrelated lookup tables."""
        joined = " | ".join(norm_cells)
        has_desc = any(k in norm_cells for k in ("description", "description/value", "field name"))
        has_size = "size" in norm_cells
        has_start = "start bit offset" in joined or "start byte offset" in joined
        has_end = "end bit offset" in joined or "end byte offset" in joined
        has_rule = (
            "value or range" in joined
            or "can it be validated" in joined
            or "expected" in joined
        )
        return has_desc and has_size and has_start and has_end and has_rule

    def _parse_dword_table(
        self,
        grid: List[List[Any]],
        header_row: int,
        part: PartitionSpec,
        section_name: str,
    ) -> int:
        headers = [self._norm_header(c) for c in grid[header_row]]
        col_dword = self._find_col(headers, ["dword"])
        col_bit = self._find_col(headers, ["bit"])
        col_val = self._find_col(headers, ["description/value", "value", "description"])
        col_notes = self._find_col(headers, ["magic number", "notes", "value"], exclude=col_val)

        max_dword = -1
        r = header_row + 1

        while r < len(grid):
            row = grid[r]
            norm_cells = [self._norm_header(c) for c in row]

            if not any(norm_cells):
                break

            non_empty = [self._clean_text(c) for c in row if self._clean_text(c)]
            if len(non_empty) == 1 and re.match(r"^\d+\.\d+", non_empty[0]):
                break
            if self._is_field_offset_header(norm_cells):
                break

            if col_bit is not None and self._norm_header(row[col_bit]) == "bit":
                r += 1
                continue

            dword_idx = self._parse_int(row[col_dword]) if col_dword is not None else None
            bit_str = self._clean_text(row[col_bit]) if col_bit is not None else ""
            raw_val = self._clean_text(row[col_val]) if col_val is not None else ""
            extra_note = self._clean_text(row[col_notes]) if col_notes is not None else ""

            if dword_idx is not None and bit_str:
                max_dword = max(max_dword, dword_idx)
                start_bit, bit_size = self._parse_bit_range(bit_str)
                byte_offset = dword_idx * 4
                field_label = (
                    extra_note
                    if extra_note and extra_note.lower() != "value"
                    else f"DWORD{dword_idx}_Bits_{bit_str}"
                )
                rule = self._parse_validation_rule(raw_val)

                part.fields.append(
                    FieldSpec(
                        section=section_name,
                        name=field_label,
                        byte_offset=byte_offset,
                        start_bit=start_bit,
                        bit_size=bit_size,
                        rule_type=rule["rule_type"],
                        expected_raw=raw_val,
                        min_val=rule["min_val"],
                        max_val=rule["max_val"],
                        exact_val=rule["exact_val"],
                        allowed_ranges=rule["allowed_ranges"],
                        allowed_values=rule["allowed_values"],
                        notes=extra_note,
                    )
                )

            r += 1

        # Derive header size directly from DWORD count (e.g., DWORD 0..3 -> 16 bytes)
        if max_dword >= 0:
            part.header_size_bytes = (max_dword + 1) * 4

        return r

    def _parse_field_offset_table(
        self,
        grid: List[List[Any]],
        header_row: int,
        part: PartitionSpec,
        section_name: str,
    ) -> int:
        headers = [self._norm_header(c) for c in grid[header_row]]
        col_desc = self._find_col(headers, ["description", "description/value", "field name"])
        col_size = self._find_col(headers, ["size"])
        col_start = self._find_col(headers, ["start bit offset", "start byte offset"])
        col_rule = self._find_col(headers, ["value or range", "expected"])
        col_fw = self._find_col(headers, ["can it be validated", "fw update"])
        col_notes = self._find_col(headers, ["remarks", "notes"])

        is_byte_mode = col_start is not None and "byte" in headers[col_start]
        base_byte_offset = part.header_size_bytes

        running_bit_cursor = 0
        rollover_bit_offset = 0

        r = header_row + 1
        while r < len(grid):
            row = grid[r]
            norm_cells = [self._norm_header(c) for c in row]

            if not any(norm_cells):
                break

            non_empty = [self._clean_text(c) for c in row if self._clean_text(c)]
            if len(non_empty) == 1 and re.match(r"^\d+\.\d+", non_empty[0]):
                break
            if self._is_table_header(norm_cells):
                break

            if col_desc is not None and self._norm_header(row[col_desc]) in ("value", "description"):
                r += 1
                continue

            name = self._clean_text(row[col_desc]) if col_desc is not None else ""
            size_val = self._parse_int(row[col_size]) if col_size is not None else None
            start_val = self._parse_int(row[col_start]) if col_start is not None else None
            rule_raw = self._clean_text(row[col_rule]) if col_rule is not None else ""
            fw_raw = self._clean_text(row[col_fw]).lower() if col_fw is not None else "no"
            notes_raw = self._clean_text(row[col_notes]) if col_notes is not None else ""

            if name and size_val is not None and start_val is not None:
                if is_byte_mode:
                    byte_offset = base_byte_offset + start_val
                    start_bit = 0
                    bit_size = size_val * 8
                else:
                    if start_val == 0 and running_bit_cursor > 0:
                        rollover_bit_offset += running_bit_cursor
                        running_bit_cursor = 0

                    abs_start_bit = rollover_bit_offset + start_val
                    byte_offset = base_byte_offset + (abs_start_bit // 8)
                    start_bit = abs_start_bit % 8
                    bit_size = size_val
                    running_bit_cursor = max(running_bit_cursor, start_val + size_val)

                rule = self._parse_validation_rule(rule_raw)

                part.fields.append(
                    FieldSpec(
                        section=section_name,
                        name=name,
                        byte_offset=byte_offset,
                        start_bit=start_bit,
                        bit_size=bit_size,
                        rule_type=rule["rule_type"],
                        expected_raw=rule_raw,
                        min_val=rule["min_val"],
                        max_val=rule["max_val"],
                        exact_val=rule["exact_val"],
                        allowed_ranges=rule["allowed_ranges"],
                        allowed_values=rule["allowed_values"],
                        compare_fw=fw_raw in ("yes", "true", "1"),
                        notes=notes_raw,
                    )
                )

            r += 1

        return r
