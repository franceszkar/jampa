export class TextNormalizer {
  normalize(input) {
    if (typeof input !== "string") {
      return "";
    }

    return (
      input
        .normalize("NFC")
        .toLowerCase()
        .trim()

        // punctuation → space
        .replace(/[!?.,。、，！？]+/g, " ")

        // collapse whitespace
        .replace(/\s+/g, " ")

        // ลดตัวอักษรลากยาว เช่น จำปาาาา → จำปาา
        // ยังเหลือ 2 ตัวเพื่อรักษาลักษณะภาษาพูดไว้บ้าง
        .replace(/(.)\1{2,}/gu, "$1$1")

        .trim()
    );
  }

  /**
   * ใช้สำหรับ matching ที่อยาก aggressive กว่า normalize ปกติ
   *
   * เช่น:
   *   "จำปาาา!!" → "จำปา"
   *   "JAMPA!!!" → "jampa"
   */
  normalizeForMatching(input) {
    return this.normalize(input)
      .replace(/(.)\1+/gu, "$1")
      .replace(/\s+/g, " ")
      .trim();
  }
}
