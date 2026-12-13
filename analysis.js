/* 影像檢查與量測介面。此原型不假裝已完成 ROI 模型或醫療量測。 */
(function () {
  function fileToDataURL(file) {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(reader.result);
      reader.onerror = () => reject(reader.error);
      reader.readAsDataURL(file);
    });
  }

  async function createRecord(imageData, sourceName) {
    const now = Date.now();
    return {
      createdAt: now,
      sourceName: sourceName || "相機拍攝",
      imageData,
      quality: "尚未完成自動品質判定",
      calibration: "未確認／未完成校色",
      device: navigator.userAgent,
      captureConditions: "未取得",
      algorithmVersion: "prototype-0.1",
      measurements: {
        scleraYellow: null,
        scleraRed: null,
        pupilBrightness: null,
        periIrisColor: null,
        leftEye: null,
        rightEye: null
      }
    };
  }

  window.ColorSafeAnalysis = { fileToDataURL, createRecord };
})();
