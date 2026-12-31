import tempfile
import unittest
from pathlib import Path
from PIL import Image, PngImagePlugin

from verify_evidence import extract_dates, match_training_name, verify_evidence


def make_minimal_pdf(path: Path, text: str) -> None:
    safe = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream = f"BT /F1 12 Tf 40 720 Td ({safe}) Tj ET".encode("latin-1")
    objs = [
        b"1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n",
        b"2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n",
        b"3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >> endobj\n",
        f"4 0 obj << /Length {len(stream)} >> stream\n".encode("latin-1") + stream + b"\nendstream endobj\n",
        b"5 0 obj << /Type /Font /Subtype /Type1 /BaseFont /Helvetica >> endobj\n",
    ]
    body = b"%PDF-1.4\n"
    offsets = []
    for o in objs:
        offsets.append(len(body))
        body += o
    xref_pos = len(body)
    body += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n".encode("latin-1")
    for off in offsets:
        body += f"{off:010d} 00000 n \n".encode("latin-1")
    body += f"trailer << /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref_pos}\n%%EOF\n".encode("latin-1")
    path.write_bytes(body)


class VerifierTests(unittest.TestCase):
    def test_date_extraction_formats(self):
        self.assertEqual(extract_dates("Completed on Dec 22, 2026"), ["2026-12-22"])
        self.assertEqual(extract_dates("Date: 12/28/2026 and 2026-12-30"), ["2026-12-28", "2026-12-30"])

    def test_fuzzy_training_name_matching(self):
        ok, score = match_training_name(
            "Certificate of Completion\ncode of business conduct & ethics\nIssued Dec 28, 2026",
            "Code of Business Conduct & Ethics",
        )
        self.assertTrue(ok)
        self.assertGreaterEqual(score, 0.9)

    def test_pdf_pass_and_date_mismatch(self):
        with tempfile.TemporaryDirectory() as tmp:
            pdf = Path(tmp) / "cert.pdf"
            make_minimal_pdf(pdf, "Certificate: Code of Business Conduct & Ethics - Completed Dec 28, 2026")
            res_ok = verify_evidence(str(pdf), "Code of Business Conduct & Ethics", "2026-12-28")
            self.assertTrue(res_ok["passed"])
            self.assertTrue(res_ok["training_match"])
            self.assertTrue(res_ok["date_match"])

            res_bad_date = verify_evidence(str(pdf), "Code of Business Conduct & Ethics", "2026-12-31")
            self.assertFalse(res_bad_date["passed"])
            self.assertIn("Date mismatch", res_bad_date["reason"])

            res_bad_name = verify_evidence(str(pdf), "POS Register Fundamentals & Split Tenders", "2026-12-28")
            self.assertFalse(res_bad_name["passed"])
            self.assertIn("Training name mismatch", res_bad_name["reason"])

    def test_png_metadata_fallback(self):
        with tempfile.TemporaryDirectory() as tmp:
            png = Path(tmp) / "screen.png"
            img = Image.new("RGB", (200, 80), color=(255, 255, 255))
            meta = PngImagePlugin.PngInfo()
            meta.add_text("Description", "Workplace Safety & Incident Reporting - Completed 2026-12-29")
            img.save(png, pnginfo=meta)
            res = verify_evidence(str(png), "Workplace Safety & Incident Reporting", "2026-12-29")
            self.assertTrue(res["passed"])


if __name__ == "__main__":
    unittest.main()
