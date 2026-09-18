import re
import unicodedata

from pythainlp.util import normalize as thai_normalize
from pythainlp.util import num_to_thaiword

URL_RE = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
MARKDOWN_RE = re.compile(r"[`*_~|>#]+")
CUSTOM_EMOJI_RE = re.compile(r"<a?:([\wก-๙]+):\d+>")
UNICODE_EMOJI_RE = re.compile(
    "[\U0001F1E0-\U0001FAFF\U00002600-\U000027BF]", flags=re.UNICODE
)
NUMBER_RE = re.compile(r"\d+(?:\.\d+)?")
LAUGH_RE = re.compile(r"(?<!\d)5{3,}(?!\d)")


def normalize_text(text: str, max_length: int = 300) -> str:
    """ทำข้อความแชตให้เหมาะกับเสียงพูด โดยจัดการ 555, URL, markdown และตัวเลข"""
    text = unicodedata.normalize("NFC", text).strip()
    if not text:
        raise ValueError("ข้อความต้องไม่ว่าง")
    if len(text) > max_length:
        raise ValueError(f"ข้อความยาวเกิน {max_length} ตัวอักษร")

    text = LAUGH_RE.sub(" ฮ่าๆ ", text)
    text = URL_RE.sub(" ลิงก์ ", text)
    text = CUSTOM_EMOJI_RE.sub(lambda match: f" {match.group(1)} ", text)
    text = UNICODE_EMOJI_RE.sub(" ", text)
    text = MARKDOWN_RE.sub(" ", text)

    def number_to_words(match: re.Match[str]) -> str:
        value = match.group(0)
        if "." in value:
            whole, fraction = value.split(".", 1)
            return f"{num_to_thaiword(int(whole))} จุด " + " ".join(
                num_to_thaiword(int(digit)) for digit in fraction
            )
        return num_to_thaiword(int(value))

    text = NUMBER_RE.sub(number_to_words, text)
    text = re.sub(r"\s+", " ", text).strip()
    text = thai_normalize(text)
    # F5-TTS มักตัดพยางค์ท้ายของข้อความสั้นเมื่อไม่มีเครื่องหมายจบประโยค
    if text and text[-1] not in ".!?。！？":
        text += "."
    return text
