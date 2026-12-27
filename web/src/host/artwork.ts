// Indexed by workspace, never by session. Artwork is private to this device.
const store = "illustrations";
function artwork<T>(
  key: string,
  run: (s: IDBObjectStore, key: string) => IDBRequest<T>,
  write = false,
) {
  return new Promise<T>((resolve, reject) => {
    const req = indexedDB.open("yanzhou.art", 1);
    req.onupgradeneeded = () => req.result.createObjectStore(store);
    req.onerror = () => reject(req.error);
    req.onsuccess = () => {
      const db = req.result;
      try {
        const tx = db.transaction(store, write ? "readwrite" : "readonly");
        const request = run(tx.objectStore(store), key);
        tx.oncomplete = () => resolve(request.result);
        tx.onabort = () => reject(tx.error ?? Error("本机无法保存题图。"));
      } catch (e) {
        reject(e);
      } finally {
        db.close();
      }
    };
  });
}
export const readArt = (key: string): Promise<Blob | undefined> =>
  artwork(key, (s, k) => s.get(k));
export const clearArt = (key: string) =>
  artwork(key, (s, k) => s.delete(k), true);
export async function setArt(key: string, file: File) {
  if (
    file.size > 8 * 1024 * 1024 ||
    !["image/png", "image/jpeg", "image/webp"].includes(file.type)
  )
    throw Error("请选择 8 MiB 以内的 JPG、PNG 或 WebP 图片。");
  const url = URL.createObjectURL(file);
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    if (image.naturalWidth * image.naturalHeight > 32_000_000)
      throw Error("请使用 3200 万像素以内的图片。");
    // Store a blob without the original filename or local path.
    await artwork(
      key,
      (s, k) => s.put(file.slice(0, file.size, file.type), k),
      true,
    );
  } finally {
    URL.revokeObjectURL(url);
  }
}
