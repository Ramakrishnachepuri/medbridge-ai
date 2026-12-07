"""Report analysis: extraction, parsing, data quality checks and plain-language explanations."""

from __future__ import annotations

from collections import Counter

from ..i18n import t
from ..models import Explanation, LabValue, QualityIssue, ReportAnalysis, ReportMeta
from .catalog import catalog, unit_known, unit_known_primary
from .extract import extract
from .parse import parse_text

LOW_OCR_CONFIDENCE = 70.0


def fmt_num(v: float) -> str:
    return f"{v:g}"


def quality_checks(values: list[LabValue], ocr_confidence: float | None = None) -> list[QualityIssue]:
    issues: list[QualityIssue] = []
    if not values:
        issues.append(QualityIssue(level="error", code="no_values", message="No lab results were found. The file may not be a lab report, or the text could not be read clearly."))
        return issues
    cat = catalog()
    counts = Counter(v.test_id or v.raw_name.lower() for v in values)
    for key, n in counts.items():
        if n > 1:
            name = cat[key].name if key in cat else key
            issues.append(QualityIssue(level="warning", code="duplicate", test=name, message=f"{name} appears {n} times. Each one is shown, please check which is correct."))
    for v in values:
        test = cat.get(v.test_id or "")
        if v.ref is None:
            issues.append(QualityIssue(level="warning", code="missing_range", test=v.name, message=f"No reference range was found for {v.name}, so it was not flagged."))
        if not v.unit:
            issues.append(QualityIssue(level="warning", code="missing_unit", test=v.name, message=f"No unit was found for {v.name}."))
        if test is None:
            issues.append(
                QualityIssue(
                    level="warning",
                    code="unknown_test",
                    test=v.raw_name,
                    message=f"{v.raw_name} is not in the plain-language list. It is still flagged against the report's range.",
                )
            )
            continue
        if v.unit and not unit_known(test, v.unit):
            issues.append(
                QualityIssue(
                    level="warning",
                    code="unexpected_unit",
                    test=v.name,
                    message=f"{v.name} is in {v.unit}, which is not a unit this app expects ({', '.join(test.units)}). Please check the original report.",
                )
            )
        lo, hi = test.plausible
        in_primary_unit = not v.unit or unit_known_primary(test, v.unit)
        if in_primary_unit and not (lo <= v.value <= hi):
            issues.append(
                QualityIssue(
                    level="error",
                    code="implausible_value",
                    test=v.name,
                    message=f"{v.name} = {v.value_text} looks like a reading error (for example a missing decimal point). Please check the original report.",
                )
            )
        if v.printed_flag in ("H", "L") and v.flag in ("low", "normal", "high"):
            expected = "high" if v.printed_flag == "H" else "low"
            if v.flag != expected:
                issues.append(
                    QualityIssue(
                        level="warning",
                        code="flag_mismatch",
                        test=v.name,
                        message=f"The report marks {v.name} as {expected}, but against its own range it is {v.flag}. Please check the original report.",
                    )
                )
    if ocr_confidence is not None and ocr_confidence < LOW_OCR_CONFIDENCE:
        issues.append(
            QualityIssue(
                level="warning",
                code="low_ocr_confidence",
                message=f"The image was hard to read (OCR confidence {ocr_confidence:.0f} of 100). Please compare every value with the original.",
            )
        )
    return issues


def explain(v: LabValue, lang: str = "en") -> Explanation:
    test = catalog().get(v.test_id or "")
    unit = v.unit or ""
    parts = []
    if v.ref is not None:
        parts.append(t("result_sentence", lang, test=v.name, value=v.value_text, unit=unit, range=v.ref.text).replace("  ", " "))
    else:
        parts.append(t("result_sentence", lang, test=v.name, value=v.value_text, unit=unit, range="-").replace("  ", " "))
    parts.append(t(f"verdict_{v.flag}", lang))
    if v.flag in ("low", "high"):
        parts.append(t("out_of_range_note", lang))
    about = test.about.get(lang) or test.about["en"] if test else t("no_catalog", lang)
    return Explanation(test=v.name, flag=v.flag, text=" ".join(parts), about=about, source_url=test.source if test else None)


def analyze_values(meta: ReportMeta, values: list[LabValue], method: str, lang: str = "en", ocr_confidence: float | None = None) -> ReportAnalysis:
    issues = quality_checks(values, ocr_confidence)
    summary = Counter(v.flag for v in values)
    return ReportAnalysis(
        meta=meta,
        values=values,
        issues=issues,
        explanations=[explain(v, lang) for v in values],
        method=method,  # type: ignore[arg-type]
        lang=lang,  # type: ignore[arg-type]
        machine_translated=lang != "en",
        summary={k: summary.get(k, 0) for k in ("low", "normal", "high", "unknown")},
        ocr_confidence=ocr_confidence,
    )


def analyze_bytes(data: bytes, lang: str = "en", max_mb: int = 8) -> ReportAnalysis:
    ex = extract(data, max_mb=max_mb)
    meta, values = parse_text(ex.text, ex.pages)
    return analyze_values(meta, values, ex.method, lang, ex.ocr_confidence)


def analyze_text(text: str, lang: str = "en") -> ReportAnalysis:
    meta, values = parse_text(text)
    return analyze_values(meta, values, "text", lang)
