"""Advisory checks, never rewrite speech or infer scientific truth."""
import re
import unicodedata

GUIDANCE = (
    "按实际议题组织正文，开头用短段说明主要问题、证据与尚存分歧。"
    "核对开场、中段、末段和问答，合并重复讨论，保留修正、阴性结果及适用条件。"
    "实验结果交代对照、数值、单位和变化方向，区分直接观察、发言人解释和未经验证的假设。"
    "未回答的问题标为待确认，不推断责任人、截止时间或因果关系。外部资料单列，不混入会议结论。"
    "提交前核对数字、专名和说话人，删除空标题及重复摘要，不展示检查过程。"
)
_QUANTITY = re.compile(
    r"(?<![a-zA-Z0-9_.])([+-]?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?)\s*"
    r"(%|°C|[fpnumkμ]?M|[numkμ]?g(?:/[mμ]?L)?|[mμ]?L|[mk]?Hz|[numμ]m|倍)(?![a-zA-Z])"
)


def quantities(text):
    normalized = unicodedata.normalize("NFKC", text).replace("−", "-")
    return {number + unit for number, unit in _QUANTITY.findall(normalized)}


def review(markdown, transcript, notebook=""):
    sources = {}
    for row in transcript:
        for key in quantities(str(row.get("text") or "")):
            sources.setdefault(key, row.get("segment_id"))
    body = re.sub(r"!\[[^\]\n]*\]\([^)\n]*\)", "", markdown)
    stated = quantities(body)
    missing = sorted(sources.keys() - stated)
    extra = sorted(stated - sources.keys() - quantities(notebook))
    seen = set()
    duplicates = []
    for line, paragraph in enumerate(body.splitlines(), 1):
        text = " ".join(paragraph.split())
        if len(text) < 32 or text.startswith(("#", "|")):
            continue
        if text in seen:
            duplicates.append(line)
        seen.add(text)
    return {
        "version": 1, "segments": len(transcript),
        "check_quantities": extra[:40], "check_count": len(extra),
        "source_only_count": len(missing),
        "source_only_examples": [{"value": key, "segment_id": sources[key]} for key in missing[:20]],
        "repeated_lines": duplicates[:30],
    }
