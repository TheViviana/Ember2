use serde::Serialize;

/// `ocr_image` 的识别行。
///
/// 坐标归一化到页面尺寸的 0..1，原点在左上角（与 PDF 标注坐标一致）；
/// Vision 原生为左下原点，换算在命令实现里完成。
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct OcrLineDto {
    pub text: String,
    pub confidence: f64,
    pub x: f64,
    pub y: f64,
    pub w: f64,
    pub h: f64,
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ocr_line_uses_camel_case_fields() {
        let json = serde_json::to_value(OcrLineDto {
            text: "扫描文字".to_string(),
            confidence: 0.98,
            x: 0.1,
            y: 0.2,
            w: 0.3,
            h: 0.04,
        })
        .expect("json");
        assert_eq!(json["text"], "扫描文字");
        assert_eq!(json["confidence"], 0.98);
        assert_eq!(json["x"], 0.1);
        assert_eq!(json["y"], 0.2);
        assert_eq!(json["w"], 0.3);
        assert_eq!(json["h"], 0.04);
    }
}
