// A photo made ready to store: upright (the camera's orientation applied), at most `max` pixels on its long side,
// JPEG at `quality` — a 4 MB phone photo of a receipt becomes ~300 KB and still reads clearly. Anything that isn't a
// photo (a PDF, a spreadsheet), or a photo this browser can't decode (HEIC on some desktops), goes up as it is.
export async function shrinkImage(file, { max = 2000, quality = 0.85 } = {}) {
  if (!file || !/^image\/(jpeg|png|webp|heic|heif)$/i.test(file.type || "")) return file;
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: "from-image" }); } catch { return file; }
  const scale = Math.min(1, max / Math.max(img.width, img.height));
  if (scale === 1 && file.size < 900 * 1024 && /jpeg/i.test(file.type)) { img.close?.(); return file; }
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  const blob = await new Promise(ok => c.toBlob(ok, "image/jpeg", quality));
  if (!blob || blob.size >= file.size) return file;
  const name = (file.name || "photo").replace(/\.[^.]+$/, "") + ".jpg";
  return new File([blob], name, { type: "image/jpeg", lastModified: Date.now() });
}

// A name for a photo taken in the app ("IMG_1234.JPG" from a phone says nothing): Receipt 2027-01-02 14-05.jpg
export const receiptName = (prefix = "Receipt") => {
  const d = new Date(), p = n => String(n).padStart(2, "0");
  return `${prefix} ${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}-${p(d.getMinutes())}.jpg`;
};
