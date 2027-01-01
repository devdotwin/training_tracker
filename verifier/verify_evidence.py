"""
Automated Python Evidence Verification Service (PDF text extraction + Image OCR).
Checks:
  1. Extracted text matches the assigned training name (normalized + fuzzy matching).
  2. If any date is found in the document, it matches the user-picked completion date.
Can run as a FastAPI HTTP service (port 8001) or directly via CLI.
"""

from __future__ import annotations

import datetime as dt
import difflib
import json
import os
import re
import sys
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

try:
    from pypdf import PdfReader
except ImportError:
    PdfReader = None  # type: ignore

try:
    from PIL import Image
except ImportError:
    Image = None  # type: ignore

try:
    import pytesseract
except ImportError:
    pytesseract = None  # type: ignore

MONTH_MAP = {
    "jan": 1, "january": 1,
    "feb": 2, "february": 2,
    "mar": 3, "march": 3,
    "apr": 4, "april": 4,
    "may": 5,
    "jun": 6, "june": 6,
    "jul": 7, "july": 7,
    "aug": 8, "august": 8,
    "sep": 9, "sept": 9, "september": 9,
    "oct": 10, "october": 10,
    "nov": 11, "november": 11,
    "dec": 12, "december": 12,
}


def normalize_text(text: str) -> str:
    text = text.lower()
    text = re.sub(r"[^a-z0-9]+", " ", text)
    return re.sub(r"\s+", " ", text).strip()


def extract_text_from_pdf(file_path: Path) -> Tuple[str, Optional[str]]:
    if PdfReader is not None:
        try:
            reader = PdfReader(str(file_path))
            chunks = [(page.extract_text() or "") for page in reader.pages]
            text = "\n".join(chunks).strip()
            if text:
                return text, None
        except Exception as exc:
            return "", f"PDF extraction error: {exc}"

    # Fallback: scan raw PDF bytes for literal parenthesized text strings
    try:
        raw = file_path.read_bytes().decode("latin-1", errors="ignore")
        literals = re.findall(r"\(([^()]{3,200})\)", raw)
        cleaned = " ".join(
            s.replace("\\(", "(").replace("\\)", ")").replace("\\\\", "\\")
            for s in literals
        ).strip()
        if cleaned:
            return cleaned, None
        return "", "No readable text layer found in PDF."
    except Exception as exc:
        return "", f"PDF fallback read error: {exc}"


def extract_text_from_image(file_path: Path) -> Tuple[str, Optional[str]]:
    if Image is None:
        return "", "Pillow is not installed for image processing."
    try:
        with Image.open(file_path) as img:
            # 1. Try Tesseract OCR if available
            if pytesseract is not None:
                try:
                    text = pytesseract.image_to_string(img).strip()
                    if text:
                        return text, None
                except Exception:
                    pass

            # 2. Fallback: check embedded PNG/EXIF text metadata (useful for generated certificates/tests)
            meta_parts: List[str] = []
            for k, v in (getattr(img, "info", {}) or {}).items():
                if isinstance(v, str) and len(v.strip()) > 2:
                    meta_parts.append(v.strip())
            if meta_parts:
                return "\n".join(meta_parts), None
    except Exception as exc:
        return "", f"Unable to open image: {exc}"

    return "", "OCR could not extract readable text from image (ensure Tesseract OCR is installed or upload a PDF certificate)."


def extract_text(file_path: Path) -> Tuple[str, Optional[str]]:
    ext = file_path.suffix.lower()
    if ext == ".pdf":
        return extract_text_from_pdf(file_path)
    if ext in (".png", ".jpg", ".jpeg"):
        return extract_text_from_image(file_path)
    return "", f"Unsupported file extension: {ext}"


def extract_dates(text: str) -> List[str]:
    found: set[str] = set()

    # 1. ISO YYYY-MM-DD or YYYY/MM/DD
    for y, m, d in re.findall(r"\b(20\d{2})[-/](\d{1,2})[-/](\d{1,2})\b", text):
        try:
            found.add(dt.date(int(y), int(m), int(d)).isoformat())
        except ValueError:
            pass

    # 2. US MM/DD/YYYY or MM-DD-YYYY
    for m, d, y in re.findall(r"\b(\d{1,2})[-/](\d{1,2})[-/](20\d{2})\b", text):
        try:
            found.add(dt.date(int(y), int(m), int(d)).isoformat())
        except ValueError:
            pass

    # 3. Month DD, YYYY (e.g., Dec 22, 2026 or December 22 2026)
    for mon, d, y in re.findall(
        r"\b(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(20\d{2})\b",
        text,
        flags=re.IGNORECASE,
    ):
        m_num = MONTH_MAP.get(mon.lower().rstrip("."))
        if m_num:
            try:
                found.add(dt.date(int(y), m_num, int(d)).isoformat())
            except ValueError:
                pass

    # 4. DD Month YYYY (e.g., 22 Dec 2026)
    for d, mon, y in re.findall(
        r"\b(\d{1,2})\s+(Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?|Aug(?:ust)?|Sep(?:t(?:ember)?)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?,?\s+(20\d{2})\b",
        text,
        flags=re.IGNORECASE,
    ):
        m_num = MONTH_MAP.get(mon.lower().rstrip("."))
        if m_num:
            try:
                found.add(dt.date(int(y), m_num, int(d)).isoformat())
            except ValueError:
                pass

    return sorted(found)


def match_training_name(extracted_text: str, training_name: str) -> Tuple[bool, float]:
    norm_doc = normalize_text(extracted_text)
    norm_target = normalize_text(training_name)
    if not norm_doc or not norm_target:
        return False, 0.0

    # Exact normalized substring match
    if norm_target in norm_doc:
        return True, 1.0

    # Token coverage check (handles minor extra words/punctuation)
    target_tokens = [t for t in norm_target.split() if len(t) > 2]
    doc_tokens = set(norm_doc.split())
    if target_tokens:
        overlap = sum(1 for t in target_tokens if t in doc_tokens) / len(target_tokens)
        if overlap >= 0.85:
            return True, round(overlap, 2)

    # Sliding-window fuzzy ratio over lines and word windows
    best = 0.0
    for line in extracted_text.splitlines():
        norm_line = normalize_text(line)
        if not norm_line:
            continue
        ratio = difflib.SequenceMatcher(None, norm_target, norm_line).ratio()
        if ratio > best:
            best = ratio

    words = norm_doc.split()
    win = max(len(norm_target.split()), 1)
    for i in range(0, max(1, len(words) - win + 1)):
        chunk = " ".join(words[i : i + win])
        ratio = difflib.SequenceMatcher(None, norm_target, chunk).ratio()
        if ratio > best:
            best = ratio

    return best >= 0.80, round(best, 2)


def verify_evidence(file_path: str, training_name: str, expected_date: str) -> Dict[str, Any]:
    path = Path(file_path)
    if not path.exists():
        return {
            "passed": False,
            "training_match": False,
            "training_score": 0.0,
            "dates_found": [],
            "date_match": False,
            "reason": f"Uploaded file not found on disk: {path.name}",
            "extracted_snippet": "",
        }

    text, err = extract_text(path)
    if err or not text.strip():
        return {
            "passed": False,
            "training_match": False,
            "training_score": 0.0,
            "dates_found": [],
            "date_match": False,
            "reason": err or "No readable text detected in uploaded evidence.",
            "extracted_snippet": "",
        }

    training_ok, score = match_training_name(text, training_name)
    dates_found = extract_dates(text)

    # Spec: if any date is found on the image/PDF, verify it matches the user-picked completion date.
    if dates_found:
        date_ok = expected_date in dates_found
    else:
        date_ok = True  # No date present on document; do not fail on absent date

    reasons: List[str] = []
    if not training_ok:
        reasons.append(
            f'Training name mismatch: could not match "{training_name}" (best similarity {int(score * 100)}%).'
        )
    if dates_found and not date_ok:
        reasons.append(
            f'Date mismatch: document contains {", ".join(dates_found)}, but user picked {expected_date}.'
        )

    passed = training_ok and date_ok
    if passed:
        date_msg = (
            f"and completion date ({expected_date})"
            if dates_found
            else "(no date printed on certificate)"
        )
        reason = f'Verified by Python checker: matched "{training_name}" ({int(score * 100)}%) {date_msg}.'
    else:
        reason = " ".join(reasons)

    snippet = re.sub(r"\s+", " ", text).strip()[:280]
    return {
        "passed": passed,
        "training_match": training_ok,
        "training_score": score,
        "dates_found": dates_found,
        "date_match": date_ok,
        "reason": reason,
        "extracted_snippet": snippet,
    }


# Optional FastAPI HTTP server
try:
    from fastapi import FastAPI
    from pydantic import BaseModel

    app = FastAPI(title="Training Evidence Verifier", version="1.0.0")

    class VerifyRequest(BaseModel):
        file_path: str
        training_name: str
        expected_date: str

    @app.get("/health")
    def health() -> Dict[str, str]:
        return {"status": "ok"}

    @app.post("/verify")
    def verify_endpoint(req: VerifyRequest) -> Dict[str, Any]:
        return verify_evidence(req.file_path, req.training_name, req.expected_date)

except ImportError:
    app = None  # type: ignore


if __name__ == "__main__":
    if len(sys.argv) == 4:
        result = verify_evidence(sys.argv[1], sys.argv[2], sys.argv[3])
        print(json.dumps(result))
    else:
        import uvicorn

        port = int(os.environ.get("VERIFIER_PORT", "8001"))
        uvicorn.run("verify_evidence:app", host="0.0.0.0", port=port, reload=False)
