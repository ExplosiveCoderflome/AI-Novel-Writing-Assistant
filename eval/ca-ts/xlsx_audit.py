#!/usr/bin/env python3
"""Tier-1 OOXML + Tier-2 live Microsoft Excel COM formula auditor for `.xlsx` deliverables."""
from __future__ import annotations

import argparse
import json
import subprocess
import zipfile
import xml.etree.ElementTree as ET
from pathlib import Path

EXCEL_ERRORS = ("#REF!", "#NAME?", "#DIV/0!", "#VALUE!", "#N/A", "#NUM!", "#NULL!")


def lt(tag: str) -> str:
    return tag.split("}", 1)[1] if "}" in tag else tag


def audit_ooxml(xlsx_path: Path) -> dict:
    with zipfile.ZipFile(xlsx_path, "r") as zf:
        names = set(zf.namelist())
        has_styles = "xl/styles.xml" in names
        wb = ET.fromstring(zf.read("xl/workbook.xml"))
        sheet_names = [el.attrib.get("name", "") for el in wb.iter() if lt(el.tag) == "sheet"]
        full_calc = any(
            el.attrib.get("fullCalcOnLoad") in ("1", "true")
            for el in wb.iter()
            if lt(el.tag) == "calcPr"
        )

        has_index = "Index" in sheet_names
        has_trace = "Traceability" in sheet_names
        formula_count = 0
        frozen_sheets = 0
        autofilter_sheets = 0
        cols_sheets = 0
        missing_markers = 0
        derived_markers = 0

        ws_names = sorted(n for n in names if n.startswith("xl/worksheets/sheet") and n.endswith(".xml"))
        for wn in ws_names:
            root = ET.fromstring(zf.read(wn))
            if any(lt(e.tag) == "pane" and e.attrib.get("state") == "frozen" for e in root.iter()):
                frozen_sheets += 1
            if any(lt(e.tag) == "autoFilter" for e in root.iter()):
                autofilter_sheets += 1
            if any(lt(e.tag) == "col" for e in root.iter()):
                cols_sheets += 1
            for el in root.iter():
                if lt(el.tag) == "f" and (el.text or "").strip():
                    formula_count += 1
                if lt(el.tag) == "t" and el.text:
                    if "MISSING (?)" in el.text:
                        missing_markers += 1
                    if el.text.strip() == "DERIVED":
                        derived_markers += 1

        return {
            "path": str(xlsx_path),
            "sheet_count": len(sheet_names),
            "sheet_names": sheet_names,
            "has_styles_xml": has_styles,
            "has_full_calc_on_load": full_calc,
            "has_index_sheet": has_index,
            "has_traceability_sheet": has_trace,
            "formula_count": formula_count,
            "frozen_sheets": frozen_sheets,
            "autofilter_sheets": autofilter_sheets,
            "styled_width_sheets": cols_sheets,
            "missing_marker_count": missing_markers,
            "derived_marker_count": derived_markers,
        }


def verify_excel_com(xlsx_path: Path) -> dict:
    escaped = str(xlsx_path).replace("'", "''")
    ps = f"""
$ErrorActionPreference = 'Stop'
$beforeIds = @(Get-Process -Name EXCEL -ErrorAction SilentlyContinue | Select-Object -ExpandProperty Id)
$xl = $null
$wb = $null
$errors = @()
$sheets = 0
$formulas = 0
try {{
    $xl = New-Object -ComObject Excel.Application
    $xl.Visible = $false
    $xl.DisplayAlerts = $false
    $wb = $xl.Workbooks.Open('{escaped}', 0, $true)
    $xl.CalculateFull()
    $sheets = $wb.Worksheets.Count
    foreach ($ws in $wb.Worksheets) {{
        $used = $ws.UsedRange
        $vals = $used.Value2
        $forms = $used.Formula
        if ($vals -is [System.Array]) {{
            $rMax = $vals.GetLength(0)
            $cMax = $vals.GetLength(1)
            for ($r = 1; $r -le $rMax; $r++) {{
                for ($c = 1; $c -le $cMax; $c++) {{
                    $f = [string]$forms[$r, $c]
                    if ($f.StartsWith('=')) {{ $formulas++ }}
                    $v = $vals[$r, $c]
                    if ($v -is [int] -and $v -lt -2146826200) {{
                        $errors += "$($ws.Name)!R$($r)C$($c):COM_ERR_$v"
                    }} else {{
                        $s = [string]$v
                        foreach ($tok in @('#REF!','#NAME?','#DIV/0!','#VALUE!','#N/A','#NUM!','#NULL!')) {{
                            if ($s -eq $tok) {{ $errors += "$($ws.Name)!R$($r)C$($c):$tok" }}
                        }}
                    }}
                }}
            }}
        }}
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($used) | Out-Null
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($ws) | Out-Null
    }}
    Write-Output (@{{ ok = $true; sheets = $sheets; formula_count = $formulas; error_count = $errors.Count; errors = $errors }} | ConvertTo-Json -Compress)
}} finally {{
    if ($wb -ne $null) {{
        $wb.Close($false)
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($wb) | Out-Null
    }}
    if ($xl -ne $null) {{
        $xl.Quit()
        [System.Runtime.Interopservices.Marshal]::ReleaseComObject($xl) | Out-Null
    }}
    [GC]::Collect()
    [GC]::WaitForPendingFinalizers()
    Start-Sleep -Milliseconds 300
    $after = Get-Process -Name EXCEL -ErrorAction SilentlyContinue
    foreach ($p in $after) {{
        if ($beforeIds -notcontains $p.Id) {{
            Stop-Process -Id $p.Id -Force -ErrorAction SilentlyContinue
        }}
    }}
}}
"""
    proc = subprocess.run(
        ["powershell", "-NoProfile", "-NonInteractive", "-Command", ps],
        capture_output=True,
        text=True,
        encoding="utf-8",
        timeout=90,
    )
    if proc.returncode != 0:
        return {"excel_com_verified": False, "formula_error_count": -1, "error": (proc.stderr or proc.stdout)[-500:]}
    data = json.loads(proc.stdout.strip().splitlines()[-1])
    return {
        "excel_com_verified": bool(data.get("ok")),
        "excel_formula_count": int(data.get("formula_count", 0)),
        "formula_error_count": int(data.get("error_count", 0)),
        "formula_errors": data.get("errors", [])[:10],
    }


def score_xlsx(m: dict, profile: str = "isbd") -> float:
    s = 0.0
    if m["has_styles_xml"]:
        s += 15.0
    if profile == "tra":
        names = set(m.get("sheet_names", []))
        if {"Summary", "Line items", "Assumptions"}.issubset(names):
            s += 20.0
        elif "Summary" in names:
            s += 10.0
    elif m["has_index_sheet"] and m["has_traceability_sheet"]:
        s += 20.0
    if m["has_full_calc_on_load"] and m["formula_count"] > 0:
        s += 20.0
    if m["sheet_count"] > 0:
        s += 10.0 * min(1.0, m["frozen_sheets"] / m["sheet_count"])
        s += 10.0 * min(1.0, m["autofilter_sheets"] / m["sheet_count"])
        s += 5.0 * min(1.0, m["styled_width_sheets"] / m["sheet_count"])
    if m.get("excel_com_verified"):
        if m.get("formula_error_count", 0) == 0:
            s += 20.0
        else:
            s += max(0.0, 20.0 - m.get("formula_error_count", 0) * 5.0)
    return round(s, 2)


def main() -> int:
    ap = argparse.ArgumentParser(description="OOXML + live Excel COM auditor for .xlsx")
    ap.add_argument("--xlsx", required=True)
    ap.add_argument("--profile", default="isbd", choices=["isbd", "tra"])
    ap.add_argument("--skip-excel-com", action="store_true")
    args = ap.parse_args()

    xlsx_path = Path(args.xlsx).resolve()
    metrics = audit_ooxml(xlsx_path)
    if not args.skip_excel_com:
        metrics.update(verify_excel_com(xlsx_path))
    else:
        metrics["excel_com_verified"] = False
        metrics["formula_error_count"] = 0
    metrics["profile"] = args.profile
    metrics["composite_xlsx_score"] = score_xlsx(metrics, profile=args.profile)
    print(json.dumps(metrics, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
