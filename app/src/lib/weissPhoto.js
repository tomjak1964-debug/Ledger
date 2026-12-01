// Weiss Validation (TEMPORARY): a validation photo made ready for the report,
// as weiss.py's prepare_photo() does — upright, at most 2000 px, JPEG at 85 —
// and the time the camera says it was taken (EXIF DateTimeOriginal, else DateTime).

// "YYYY:MM:DD HH:MM:SS" from a JPEG's EXIF block, or null.
export function exifTaken(buf) {
  try {
    const v = new DataView(buf);
    if (v.getUint16(0) !== 0xffd8) return null;
    let o = 2;
    while (o + 4 < v.byteLength) {
      const marker = v.getUint16(o), len = v.getUint16(o + 2);
      if (marker === 0xffe1 && v.getUint32(o + 4) === 0x45786966) return readTiff(v, o + 10);   // "Exif"
      if ((marker & 0xff00) !== 0xff00 || marker === 0xffda) return null;
      o += 2 + len;
    }
  } catch { /* not a JPEG we can read */ }
  return null;
}
function readTiff(v, t) {
  const le = v.getUint16(t) === 0x4949;
  const u16 = o => v.getUint16(t + o, le), u32 = o => v.getUint32(t + o, le);
  const tags = ifd => {
    const n = u16(ifd), out = {};
    for (let i = 0; i < n; i++) { const e = ifd + 2 + i * 12; out[u16(e)] = { type: u16(e + 2), count: u32(e + 4), at: e + 8 }; }
    return out;
  };
  const ascii = e => {
    if (!e || e.type !== 2) return null;
    const at = e.count > 4 ? u32(e.at) : e.at;
    let s = ""; for (let i = 0; i < e.count - 1; i++) s += String.fromCharCode(v.getUint8(t + at + i));
    return s;
  };
  const ifd0 = tags(u32(4));
  const exif = ifd0[0x8769] ? tags(u32(ifd0[0x8769].at)) : {};
  const raw = ascii(exif[0x9003]) || ascii(ifd0[0x0132]);
  const m = raw && raw.match(/^(\d{4}):(\d\d):(\d\d) (\d\d):(\d\d):(\d\d)/);
  if (!m) return null;
  const d = new Date(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +m[6]);   // camera time is local
  return isNaN(d) ? null : d.toISOString();
}

// → { blob (JPEG), takenAt (ISO or null) }. The browser turns the photo upright
// from its EXIF orientation as it decodes it.
export async function preparePhoto(file) {
  const buf = await file.arrayBuffer();
  const takenAt = exifTaken(buf);
  let img;
  try { img = await createImageBitmap(file, { imageOrientation: "from-image" }); }
  catch { throw new Error(`${file.name || "This photo"} can't be read here — send it as a JPEG (on an iPhone: Settings → Camera → Formats → Most Compatible).`); }
  const scale = Math.min(1, 2000 / Math.max(img.width, img.height));
  const c = document.createElement("canvas");
  c.width = Math.round(img.width * scale); c.height = Math.round(img.height * scale);
  c.getContext("2d").drawImage(img, 0, 0, c.width, c.height);
  img.close?.();
  const blob = await new Promise((ok, no) => c.toBlob(b => b ? ok(b) : no(new Error("Couldn't make the JPEG")), "image/jpeg", 0.85));
  return { blob, takenAt };
}
