import pytest

from app.normalizer import normalize_text


def test_laughter_is_not_read_as_number():
    assert "ฮ่าๆ" in normalize_text("ตลกมาก 55555")


def test_url_markdown_and_number():
    result = normalize_text("ดู **นี่** https://example.com เลข 12")
    assert "https" not in result
    assert "**" not in result
    assert "สิบสอง" in result


def test_length_limit():
    with pytest.raises(ValueError):
        normalize_text("ก" * 4, max_length=3)

