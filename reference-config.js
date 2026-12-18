// Only publish URLs to approved aggregate JSON, never tokens or raw image archives.
// A null URL keeps the corresponding restricted source disabled.
window.ColorSafeReferenceURLs = Object.freeze({
  eyehealer: null,
  sbvpi: null,
  conjunctiva: "./references/conjunctiva.json"
});
