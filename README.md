import logging
import re
from dataclasses import dataclass, field
from typing import Dict, List, Optional

import pandas as pd
import urllib3
from redminelib import Redmine

urllib3.disable_warnings()


@dataclass
class RedmineConfig:
    url: str
    api_key: str
    projects: List[str]
    verify_ssl: bool = False
    proxies: Optional[Dict[str, str]] = None
    # Optional: map { "Strider Field Name": "Standard Column Name" } if names differ
    custom_field_aliases: Dict[str, str] = field(default_factory=dict)


class :

    OPEN_STATUSES = {"new", "inbox", "todo", "run"}

    def __init__(self, config: RedmineConfig, logger: Optional[logging.Logger] = None):
        self.config = config
        self.base_url = config.url.rstrip("/")
        self.logger = logger or logging.getLogger(self.__class__.__name__)
        self.redmine: Optional[Redmine] = None

    def connect(self) -> Redmine:
        req_kwargs = {"verify": self.config.verify_ssl}
        if self.config.proxies:
            req_kwargs["proxies"] = self.config.proxies

        self.logger.info(f"Connecting to Redmine: {self.base_url}")
        self.redmine = Redmine(self.base_url, key=self.config.api_key, requests=req_kwargs)
        user = self.redmine.user.get("current")
        self.logger.info(f"Connected as: {user.firstname} {user.lastname} ({user.login})")
        return self.redmine

    def _resolve_project_id(self, project_name_or_id: str) -> str:
        """Resolves display name (e.g. 'CTS-SBR') to Redmine's internal identifier."""
        for proj in self.redmine.project.all():
            if project_name_or_id.lower() in {proj.name.lower(), proj.identifier.lower()}:
                return proj.identifier
        self.logger.warning(f"Project '{project_name_or_id}' not matched in project list; using raw value.")
        return project_name_or_id

    @staticmethod
    def _safe_str(issue, attr: str, default: str) -> str:
        val = getattr(issue, attr, None)
        return str(val) if val is not None else default

    def _extract_custom_fields(self, issue) -> Dict[str, str]:
        row_custom = dict(self.DEFAULT_FALLBACKS)
        # Normalize target names for resilient matching (handles whitespace/case)
        normalized_targets = {col.strip().lower(): col for col in self.COLUMNS_CUSTOM}
        for alias, target in self.config.custom_field_aliases.items():
            normalized_targets[alias.strip().lower()] = target

        custom_fields = getattr(issue, "custom_fields", None)
        if not custom_fields:
            return row_custom

        for cf in custom_fields:
            cf_name = str(cf.get("name", "")).strip().lower()
            if cf_name in normalized_targets:
                target_col = normalized_targets[cf_name]
                val = cf.get("value")
                if val not in (None, "", []):
                    row_custom[target_col] = ", ".join(map(str, val)) if isinstance(val, list) else str(val)

        return row_custom

    def fetch_project_df(self, project_name: str) -> pd.DataFrame:
        if self.redmine is None:
            self.connect()

        proj_id = self._resolve_project_id(project_name)
        self.logger.info(f"Fetching all issues for project '{project_name}' (id='{proj_id}')...")
        issues = self.redmine.issue.filter(project_id=proj_id, status_id="*")

        rows = []
        for issue in issues:
            base_row = {
                "issue_id": int(issue.id),
                "project": self._safe_str(issue, "project", "NA-projectName"),
                "tracker": self._safe_str(issue, "tracker", "NA-tracker"),
                "author": self._safe_str(issue, "author", "NA-author"),
                "status": self._safe_str(issue, "status", "NA-status"),
                "priority": self._safe_str(issue, "priority", "NA-priority"),
                "subject": self._safe_str(issue, "subject", "NA-subj"),
                "assignee": self._safe_str(issue, "assigned_to", "NA-Assignee"),
                "created_on": self._safe_str(issue, "created_on", "NA-Date"),
                "updated_on": self._safe_str(issue, "updated_on", "NA-Date"),
            }
            base_row.update(self._extract_custom_fields(issue))
            rows.append(base_row)

        all_cols = self.COLUMNS_DEFAULT + self.COLUMNS_CUSTOM
        df = pd.DataFrame(rows, columns=all_cols)
        self.logger.info(f"Fetched {len(df)} issues from '{project_name}'.")
        return df

    def fetch_all_projects_df(self) -> pd.DataFrame:
        """Returns the 17-column consolidated DataFrame (sorted ascending by issue_id)."""
        dfs = [self.fetch_project_df(proj) for proj in self.config.projects]
        if not dfs:
            return pd.DataFrame(columns=self.COLUMNS_DEFAULT + self.COLUMNS_CUSTOM)

        merged = pd.concat(dfs, ignore_index=True)
        merged = (
            merged.sort_values(by="issue_id", ascending=True)
            .drop_duplicates(subset=["issue_id"], keep="first")
            .fillna("NoValue")
            .reset_index(drop=True)
        )
        return merged

    @staticmethod
    def _match_keywords(word_list: List[str], text: str) -> str:
        if not text or str(text).lower() in {"none", "nan", "novalue", "na-tag"}:
            return ""
        lower_text = str(text).lower()
        return ",".join(word for word in word_list if word in lower_text)

    def build_excel_ready_df(self, df: pd.DataFrame, start_excel_row: int = 2) -> pd.DataFrame:
        """
        Transforms the 17-column DataFrame into the final Excel-ready format:
        - Converts issue_id into a direct HYPERLINK formula pointing to the new server
        - Populates derived columns matching redmine_automation_consolidated.py
        """
        excel_df = df.copy()

        # 1. Hyperlink pointing to Strider Redmine
        excel_df["issue_id"] = excel_df["issue_id"].apply(
            lambda tid: f'=HYPERLINK("{self.base_url}/issues/{tid}", "{tid}")'
        )

        # 2. Excel formula & derived columns (matching Columns Q–Y)
        row_nums = range(start_excel_row, start_excel_row + len(excel_df))
        excel_df["Author_Team"] = [f"=VLOOKUP(D{r},DoNotDelete_Team!$B$1:$D$999,2,)" for r in row_nums]
        excel_df["Assignee_Team"] = [f"=VLOOKUP(H{r},DoNotDelete_Team!$B$1:$D$999,2,)" for r in row_nums]
        excel_df["Assignee_MGR"] = [f"=VLOOKUP(H{r},DoNotDelete_Team!$B$1:$D$999,3,)" for r in row_nums]
        excel_df["Review_Ticket"] = "None"
        excel_df["Open_Closed"] = [
            f'=IF(OR(E{r}="new",E{r}="inbox",E{r}="todo",E{r}="run"),"Open","Closed")'
            for r in row_nums
        ]
        excel_df["Days_Since_Update"] = [f"=TODAY()-J{r}" for r in row_nums]
        excel_df["Issue_Class"] = excel_df["TAG"].apply(lambda t: self._match_keywords(self.TAG_LIST, t))
        excel_df["CS_Priority"] = excel_df["TAG"].apply(lambda t: self._match_keywords(self.PRIORITY_LIST, t))
        excel_df["Week_Plan"] = "New-ticket"

        return excel_df


if __name__ == "__main__":
    logging.basicConfig(level=logging.INFO, format="%(asctime)s : %(levelname)s : %(message)s")

    config = RedmineConfig(
        url="",
        api_key="",
        projects=["", ""],
        verify_ssl=False,
    )

    fetcher = (config)

    # Step 1: 17-column raw format (matches redmine_data_consolidated.py CSV output)
    raw_df = fetcher.fetch_all_projects_df()
    print("\n--- 17-Column Consolidated Format (First 5 rows) ---")
    print(raw_df.head())

    # Step 2: Final Excel-ready format (with Strider hyperlinks + derived columns)
    excel_ready_df = fetcher.build_excel_ready_df(raw_df, start_excel_row=2)
    print("\n--- Final Excel-Ready Format (Columns & First 5 rows) ---")
    print(excel_ready_df.columns.tolist())
    print(excel_ready_df.head())
