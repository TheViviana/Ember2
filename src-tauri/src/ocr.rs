//! 图片文字识别（OCR）：把页面图像转成文本行，供扫描版 PDF 的选区标注使用。
//!
//! 只暴露系统能力（macOS Vision）；PDF 解析与页面渲染仍在前端 pdf.js。
//! 识别结果只回传给阅读器，不写回 PDF、不落盘。

use crate::ipc::error::E_OCR_FAILED;
use crate::ipc::ocr::OcrLineDto;
use crate::ipc::ErrorPayload;

/// `ocr_image`：识别 base64 图片（JPEG / PNG）中的文字行。
///
/// Vision 调用是同步且 CPU 密集的，放到阻塞线程池，避免占用 IPC 运行时。
#[tauri::command]
pub async fn ocr_image(image_base64: String) -> Result<Vec<OcrLineDto>, ErrorPayload> {
    tauri::async_runtime::spawn_blocking(move || recognize(&image_base64))
        .await
        .map_err(|error| ErrorPayload::new(E_OCR_FAILED, format!("文字识别未能执行：{error}")))?
        .map_err(|message| ErrorPayload::new(E_OCR_FAILED, message))
}

#[cfg(target_os = "macos")]
fn recognize(image_base64: &str) -> Result<Vec<OcrLineDto>, String> {
    use base64::Engine as _;
    use objc2::rc::{autoreleasepool, Retained};
    use objc2::runtime::AnyObject;
    use objc2::AnyThread;
    use objc2_foundation::{NSArray, NSData, NSDictionary, NSString};
    use objc2_vision::{
        VNImageOption, VNImageRequestHandler, VNRecognizeTextRequest, VNRequest,
        VNRequestTextRecognitionLevel,
    };

    let bytes = base64::engine::general_purpose::STANDARD
        .decode(image_base64)
        .map_err(|error| format!("页面图像不是合法的 base64：{error}"))?;
    if bytes.is_empty() {
        return Err("页面图像为空".to_string());
    }

    autoreleasepool(|_| {
        let data = NSData::with_bytes(&bytes);

        let request = VNRecognizeTextRequest::new();
        request.setRecognitionLevel(VNRequestTextRecognitionLevel::Accurate);
        request.setUsesLanguageCorrection(true);
        // 中英混排是主要场景；语言提示同时给简繁，避免单语模型把字形认错。
        let languages: Vec<Retained<NSString>> = ["zh-Hans", "zh-Hant", "en-US"]
            .into_iter()
            .map(NSString::from_str)
            .collect();
        request.setRecognitionLanguages(&NSArray::from_retained_slice(&languages));

        let options = NSDictionary::<VNImageOption, AnyObject>::new();
        let handler = VNImageRequestHandler::initWithData_options(
            VNImageRequestHandler::alloc(),
            &data,
            &options,
        );

        // performRequests 需要 VNRequest 数组；识别结果仍从具体子类读取。
        let boxed: Retained<VNRequest> = request.clone().into_super().into_super();
        let requests = NSArray::from_retained_slice(&[boxed]);
        handler
            .performRequests_error(&requests)
            .map_err(|error| format!("Vision 识别失败：{}", error.localizedDescription()))?;

        let Some(results) = request.results() else {
            return Ok(Vec::new());
        };
        let mut lines = Vec::with_capacity(results.count());
        for index in 0..results.count() {
            let observation = results.objectAtIndex(index);
            let Some(candidate) = observation.topCandidates(1).firstObject() else {
                continue;
            };
            let text = candidate.string().to_string();
            if text.trim().is_empty() {
                continue;
            }
            // SAFETY: boundingBox 是只读属性，observation 在本次调用期间有效。
            let rect = unsafe { observation.boundingBox() };
            lines.push(OcrLineDto {
                text,
                confidence: f64::from(candidate.confidence()),
                x: rect.origin.x,
                y: 1.0 - (rect.origin.y + rect.size.height),
                w: rect.size.width,
                h: rect.size.height,
            });
        }
        Ok(lines)
    })
}

#[cfg(not(target_os = "macos"))]
fn recognize(_image_base64: &str) -> Result<Vec<OcrLineDto>, String> {
    Err("当前平台不支持图片文字识别".to_string())
}
